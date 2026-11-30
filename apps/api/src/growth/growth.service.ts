import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PromoDuration, PromoOffer } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { StripeClient } from '../billing/stripe.client';
import { AuthenticatedActor } from '../common/types/actor.type';
import { RequestMeta } from '../common/types/request-meta.type';
import { assertStepUp } from '../common/utils/step-up';

export const GROWTH_MANAGE = 'growth.manage';
export const GROWTH_APPROVE = 'growth.approve';
const CODE = /^[A-Z0-9][A-Z0-9_-]{2,39}$/;

export type PromoInput = {
  code: string;
  name: string;
  percentOffBps?: number | null;
  amountOffMinor?: number | null;
  currency?: string | null;
  duration: PromoDuration;
  durationMonths?: number | null;
  maxRedemptions?: number | null;
  expiresAt?: string | null;
  firstTimeOnly?: boolean;
  note: string;
};

const view = (p: PromoOffer) => ({ ...p, amountOffMinor: p.amountOffMinor?.toString() ?? null });

/**
 * Marketing & Growth (Super Admin V12): subscription promo codes and the
 * conversion funnel. A promo code is a discount on revenue, so it follows the
 * same rule as other financial policy: requested by one administrator and
 * approved by a different one with a recent two-factor sign-in. Only then is
 * it created in Stripe (coupon + promotion code, idempotent), where checkout
 * accepts it. Codes are deactivated, never deleted.
 */
@Injectable()
export class GrowthService implements OnModuleInit {
  private readonly log = new Logger(GrowthService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly stripe: StripeClient,
  ) {}

  onModuleInit() {
    this.jobs.registerPeriodic('growth.promo.sync', 60 * 60_000, async () => void (this.stripe.configured ? await this.syncRedemptions() : undefined));
  }

  // ── Promo codes ─────────────────────────────────────────────────────────

  async promos(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, GROWTH_MANAGE);
    const rows = await this.prisma.promoOffer.findMany({ orderBy: { createdAt: 'desc' }, take: 300 });
    return rows.map(view);
  }

  private validate(input: PromoInput) {
    const code = input.code.trim().toUpperCase();
    if (!CODE.test(code)) throw new BadRequestException({ code: 'CODE_INVALID', message: 'Use 3–40 letters, numbers, dashes or underscores.' });
    const percent = input.percentOffBps ?? null;
    const amount = input.amountOffMinor ?? null;
    if ((percent === null) === (amount === null)) throw new BadRequestException({ code: 'DISCOUNT_INVALID', message: 'Set either a percentage or a fixed amount.' });
    if (percent !== null && (!Number.isInteger(percent) || percent < 1 || percent > 10_000)) throw new BadRequestException({ code: 'DISCOUNT_INVALID', message: 'The percentage must be between 0.01% and 100%.' });
    const currency = amount !== null ? (input.currency ?? '').trim().toUpperCase() : null;
    if (amount !== null && (!Number.isInteger(amount) || amount < 1 || !/^[A-Z]{3}$/.test(currency ?? ''))) throw new BadRequestException({ code: 'DISCOUNT_INVALID', message: 'A fixed discount needs a positive amount in minor units and a currency.' });
    const months = input.duration === 'REPEATING' ? (input.durationMonths ?? null) : null;
    if (input.duration === 'REPEATING' && (!months || months < 1 || months > 36)) throw new BadRequestException({ code: 'DURATION_INVALID', message: 'Repeating discounts last 1–36 months.' });
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt.getTime() <= Date.now())) throw new BadRequestException({ code: 'EXPIRY_INVALID', message: 'The expiry must be in the future.' });
    const max = input.maxRedemptions ?? null;
    if (max !== null && (!Number.isInteger(max) || max < 1)) throw new BadRequestException({ code: 'LIMIT_INVALID', message: 'The redemption limit must be at least 1.' });
    return { code, name: input.name.trim(), percentOffBps: percent, amountOffMinor: amount !== null ? BigInt(amount) : null, currency, duration: input.duration, durationMonths: months, maxRedemptions: max, expiresAt, firstTimeOnly: !!input.firstTimeOnly, note: input.note.trim() };
  }

  async requestPromo(actorId: string, input: PromoInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, GROWTH_MANAGE);
    const data = this.validate(input);
    const exists = await this.prisma.promoOffer.findUnique({ where: { code: data.code } });
    if (exists) throw new ConflictException({ code: 'CODE_TAKEN', message: 'That code has already been used. Choose another.' });
    const p = await this.prisma.promoOffer.create({ data: { ...data, requestedBy: actorId } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'growth.promo.request', targetType: 'promo_offer', targetId: p.id, afterState: { code: p.code, percentOffBps: p.percentOffBps, amountOffMinor: p.amountOffMinor?.toString() ?? null, currency: p.currency, duration: p.duration }, requestMeta: meta });
    return view(p);
  }

  /** A different administrator approves (creates it in Stripe) or rejects. */
  async decidePromo(actor: AuthenticatedActor, id: string, approve: boolean, note: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, GROWTH_APPROVE);
    const p = await this.prisma.promoOffer.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'PROMO_NOT_FOUND', message: 'Promo code not found.' });
    if (p.requestedBy === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must approve this promo code.' });
    if (p.status !== 'PENDING_APPROVAL') throw new ConflictException({ code: 'PROMO_NOT_PENDING', message: 'This promo code has already been decided.' });
    if (!approve) {
      const moved = await this.prisma.promoOffer.updateMany({ where: { id, status: 'PENDING_APPROVAL' }, data: { status: 'REJECTED', reviewedBy: actor.userId, reviewedAt: new Date(), decisionNote: note.trim() } });
      if (moved.count !== 1) throw new ConflictException({ code: 'PROMO_NOT_PENDING', message: 'This promo code has already been decided.' });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'growth.promo.reject', targetType: 'promo_offer', targetId: id, reason: note, requestMeta: meta });
      return view(await this.prisma.promoOffer.findUniqueOrThrow({ where: { id } }));
    }
    assertStepUp(actor);
    if (p.expiresAt && p.expiresAt.getTime() <= Date.now()) throw new ConflictException({ code: 'PROMO_EXPIRED', message: 'This promo code expired before it was approved.' });
    // Stripe first (idempotent per offer), then mark active only if still pending.
    const coupon = await this.stripe.request<{ id: string }>(
      'POST',
      '/coupons',
      {
        name: p.name.slice(0, 40),
        ...(p.percentOffBps !== null ? { percent_off: p.percentOffBps / 100 } : { amount_off: Number(p.amountOffMinor), currency: p.currency!.toLowerCase() }),
        duration: p.duration.toLowerCase(),
        ...(p.duration === 'REPEATING' ? { duration_in_months: p.durationMonths! } : {}),
        metadata: { promoOfferId: p.id },
      },
      `promo-coupon:${p.id}`,
    );
    const promo = await this.stripe.request<{ id: string }>(
      'POST',
      '/promotion_codes',
      {
        coupon: coupon.id,
        code: p.code,
        ...(p.maxRedemptions ? { max_redemptions: p.maxRedemptions } : {}),
        ...(p.expiresAt ? { expires_at: Math.floor(p.expiresAt.getTime() / 1000) } : {}),
        ...(p.firstTimeOnly ? { restrictions: { first_time_transaction: true } } : {}),
        metadata: { promoOfferId: p.id },
      },
      `promo-code:${p.id}`,
    );
    const moved = await this.prisma.promoOffer.updateMany({
      where: { id, status: 'PENDING_APPROVAL' },
      data: { status: 'ACTIVE', reviewedBy: actor.userId, reviewedAt: new Date(), decisionNote: note.trim(), providerCouponId: coupon.id, providerPromotionCodeId: promo.id },
    });
    if (moved.count !== 1) throw new ConflictException({ code: 'PROMO_NOT_PENDING', message: 'This promo code has already been decided.' });
    await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'growth.promo.approve', targetType: 'promo_offer', targetId: id, reason: note, afterState: { providerCouponId: coupon.id, providerPromotionCodeId: promo.id }, requestMeta: meta });
    return view(await this.prisma.promoOffer.findUniqueOrThrow({ where: { id } }));
  }

  async deactivatePromo(actorId: string, id: string, reason: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, GROWTH_MANAGE);
    const p = await this.prisma.promoOffer.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'PROMO_NOT_FOUND', message: 'Promo code not found.' });
    if (p.status !== 'ACTIVE') throw new ConflictException({ code: 'PROMO_NOT_ACTIVE', message: 'Only active promo codes can be deactivated.' });
    if (p.providerPromotionCodeId) await this.stripe.request('POST', `/promotion_codes/${encodeURIComponent(p.providerPromotionCodeId)}`, { active: false });
    await this.prisma.promoOffer.update({ where: { id }, data: { status: 'DEACTIVATED', deactivatedAt: new Date() } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'growth.promo.deactivate', targetType: 'promo_offer', targetId: id, reason, requestMeta: meta });
    return { id, deactivated: true };
  }

  /** Redemption counts come from Stripe (the system of record for discounts). */
  async syncRedemptions(actorId?: string) {
    if (actorId) await this.rbac.assertGlobalPermission(actorId, GROWTH_MANAGE);
    const rows = await this.prisma.promoOffer.findMany({ where: { providerPromotionCodeId: { not: null }, status: { in: ['ACTIVE', 'DEACTIVATED'] } } });
    let synced = 0;
    for (const p of rows) {
      try {
        const s = await this.stripe.request<{ times_redeemed: number; active: boolean }>('GET', `/promotion_codes/${encodeURIComponent(p.providerPromotionCodeId!)}`);
        await this.prisma.promoOffer.update({ where: { id: p.id }, data: { timesRedeemed: s.times_redeemed, syncedAt: new Date(), ...(p.status === 'ACTIVE' && !s.active ? { status: 'DEACTIVATED', deactivatedAt: new Date() } : {}) } });
        synced++;
      } catch (e) {
        this.log.warn(`Promo ${p.code} sync failed: ${(e as Error).message}`);
      }
    }
    return { synced };
  }

  // ── Analytics ───────────────────────────────────────────────────────────

  /**
   * Monthly acquisition funnel (UTC) from stored records: sign-ups, first
   * project, first paid invoice, partner-referred sign-ups and confirmed
   * newsletter subscribers. Page traffic is not collected here.
   */
  async funnel(actorId: string, months = 6) {
    await this.rbac.assertGlobalPermission(actorId, GROWTH_MANAGE);
    const n = Math.min(Math.max(Math.floor(months) || 6, 1), 24);
    const since = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - (n - 1), 1));
    const series = async (sql: Promise<{ m: Date; n: bigint }[]>) => new Map((await sql).map((r) => [r.m.toISOString().slice(0, 7), Number(r.n)]));
    const [signups, activated, paid, referred, newsletter] = await Promise.all([
      series(this.prisma.$queryRaw`SELECT date_trunc('month', created_at AT TIME ZONE 'UTC') AS m, count(*)::bigint AS n FROM users WHERE created_at >= ${since} GROUP BY 1`),
      series(this.prisma.$queryRaw`SELECT date_trunc('month', f AT TIME ZONE 'UTC') AS m, count(*)::bigint AS n FROM (SELECT min(created_at) AS f FROM projects GROUP BY workspace_id) x WHERE f >= ${since} GROUP BY 1`),
      series(this.prisma.$queryRaw`SELECT date_trunc('month', f AT TIME ZONE 'UTC') AS m, count(*)::bigint AS n FROM (SELECT min(coalesce(issued_at, created_at)) AS f FROM invoices WHERE status = 'PAID' GROUP BY workspace_id) x WHERE f >= ${since} GROUP BY 1`),
      series(this.prisma.$queryRaw`SELECT date_trunc('month', attributed_at AT TIME ZONE 'UTC') AS m, count(*)::bigint AS n FROM partner_referrals WHERE attributed_at >= ${since} GROUP BY 1`),
      series(this.prisma.$queryRaw`SELECT date_trunc('month', confirmed_at AT TIME ZONE 'UTC') AS m, count(*)::bigint AS n FROM newsletter_subscribers WHERE confirmed_at >= ${since} GROUP BY 1`),
    ]);
    const rows = Array.from({ length: n }, (_, i) => {
      const d = new Date(Date.UTC(since.getUTCFullYear(), since.getUTCMonth() + i, 1));
      const k = d.toISOString().slice(0, 7);
      return { month: k, signups: signups.get(k) ?? 0, activated: activated.get(k) ?? 0, firstPaid: paid.get(k) ?? 0, referred: referred.get(k) ?? 0, newsletter: newsletter.get(k) ?? 0 };
    });
    const total = (k: keyof (typeof rows)[number]) => rows.reduce((s, r) => s + (typeof r[k] === 'number' ? (r[k] as number) : 0), 0);
    return { since, months: rows, totals: { signups: total('signups'), activated: total('activated'), firstPaid: total('firstPaid'), referred: total('referred'), newsletter: total('newsletter') } };
  }

  async overview(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, GROWTH_MANAGE);
    const [promos, subscribers, partners, programs, funnel] = await Promise.all([
      this.prisma.promoOffer.groupBy({ by: ['status'], _count: true, _sum: { timesRedeemed: true } }),
      this.prisma.newsletterSubscriber.groupBy({ by: ['status'], _count: true }),
      this.prisma.partnerAccount.groupBy({ by: ['status'], _count: true }),
      this.prisma.referralProgram.count({ where: { status: 'ACTIVE' } }),
      this.funnel(actorId, 3),
    ]);
    return {
      stripeConfigured: this.stripe.configured,
      promos: promos.map((p) => ({ status: p.status, count: p._count, redeemed: p._sum.timesRedeemed ?? 0 })),
      newsletter: subscribers.map((s) => ({ status: s.status, count: s._count })),
      partners: partners.map((p) => ({ status: p.status, count: p._count })),
      activePrograms: programs,
      funnel,
    };
  }
}
