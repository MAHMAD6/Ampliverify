import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CommissionRule, CommissionRuleScope, CommissionRuleStatus, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { SettingsService } from '../commerce/settings.service';
import { AuthenticatedActor } from '../common/types/actor.type';
import { RequestMeta } from '../common/types/request-meta.type';
import { assertStepUp } from '../common/utils/step-up';
import { LISTING_CATEGORIES } from './marketplace.service';

export const COMMISSION_PERMISSION = 'marketplace.commission';
const MAX_BPS = 5000;
const MARKET_SETTING = 'marketplace.terms';
/** Precedence (Business Rules §3): documented seller agreement → product override → category rule → global policy. */
export const PRECEDENCE: CommissionRuleScope[] = ['SELLER', 'PRODUCT', 'CATEGORY', 'GLOBAL'];

type Db = Prisma.TransactionClient | PrismaService;
export type ListingRef = { id: string; sellerId: string; category: string | null };
export type ResolvedCommission = {
  ruleId: string | null;
  source: CommissionRuleScope | 'MARKETPLACE_SETTINGS';
  rateBps: number;
  version: number | null;
  effectiveFrom: string | null;
};

export type RuleInput = {
  scope: CommissionRuleScope;
  targetKey?: string | null;
  rateBps: number;
  minAffiliateBps?: number | null;
  effectiveFrom?: string | null;
  effectiveTo?: string | null;
  agreementRef?: string | null;
  note: string;
};

/** Exact minor-unit allocation: the platform fee is rounded down, the seller receives the remainder (AT-031). */
export function allocate(priceMinor: bigint, rateBps: number) {
  const platformMinor = (priceMinor * BigInt(rateBps)) / 10_000n;
  return { platformMinor, sellerMinor: priceMinor - platformMinor };
}

const targetOf = (scope: CommissionRuleScope, l: ListingRef) => (scope === 'GLOBAL' ? null : scope === 'CATEGORY' ? l.category?.toLowerCase() ?? undefined : scope === 'PRODUCT' ? l.id : l.sellerId);

/**
 * Commission & Payout Policy (V12 Marketplace Management; Business Rules §3).
 * Rules are versioned per target; a rule becomes ACTIVE only when a second
 * administrator approves it with a recent MFA sign-in, and activation closes
 * the previous rule for that target at the new rule's start, so every change
 * is prospective. Checkout stores the resolved rule on the order, which is
 * never recomputed. Without any approved rule, the single rate in
 * Marketplace Settings applies (0% until an administrator sets it).
 */
@Injectable()
export class CommissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Rate in force for a listing at `at`. */
  async resolve(l: ListingRef, at = new Date(), db: Db = this.prisma): Promise<ResolvedCommission> {
    const candidates = PRECEDENCE.map((scope) => ({ scope, targetKey: targetOf(scope, l) })).filter((c) => c.targetKey !== undefined);
    const rules = await db.commissionRule.findMany({
      where: {
        status: 'ACTIVE',
        effectiveFrom: { lte: at },
        OR: [{ effectiveTo: null }, { effectiveTo: { gt: at } }],
        AND: [{ OR: candidates.map((c) => ({ scope: c.scope, targetKey: c.targetKey })) }],
      },
      orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
    });
    for (const scope of PRECEDENCE) {
      const r = rules.find((x) => x.scope === scope);
      if (r) return { ruleId: r.id, source: scope, rateBps: r.rateBps, version: r.version, effectiveFrom: r.effectiveFrom.toISOString() };
    }
    const terms = await this.settings.get<{ commissionBps?: number }>(MARKET_SETTING, {});
    return { ruleId: null, source: 'MARKETPLACE_SETTINGS', rateBps: terms.commissionBps ?? 0, version: null, effectiveFrom: null };
  }

  private async read(actorId: string) {
    const ok = (await this.rbac.hasPermission(actorId, 'marketplace.manage')) || (await this.rbac.hasPermission(actorId, COMMISSION_PERMISSION));
    if (!ok) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You do not have permission to view commission policy.' });
  }

  async list(actorId: string, filters: { scope?: string; status?: string } = {}) {
    await this.read(actorId);
    const where: Prisma.CommissionRuleWhereInput = {};
    if (filters.scope && (Object.values(CommissionRuleScope) as string[]).includes(filters.scope)) where.scope = filters.scope as CommissionRuleScope;
    if (filters.status && (Object.values(CommissionRuleStatus) as string[]).includes(filters.status)) where.status = filters.status as CommissionRuleStatus;
    const rules = await this.prisma.commissionRule.findMany({ where, orderBy: [{ scope: 'asc' }, { targetKey: 'asc' }, { version: 'desc' }], take: 500 });
    const ids = [...new Set(rules.flatMap((r) => [r.requestedBy, r.reviewedBy]).filter((x): x is string => !!x))];
    const listingIds = rules.filter((r) => r.scope === 'PRODUCT' && r.targetKey).map((r) => r.targetKey!);
    const sellerIds = rules.filter((r) => r.scope === 'SELLER' && r.targetKey).map((r) => r.targetKey!);
    const [people, listings, sellers, terms] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, displayName: true } }),
      this.prisma.marketplaceListing.findMany({ where: { id: { in: listingIds } }, select: { id: true, title: true } }),
      this.prisma.sellerProfile.findMany({ where: { userId: { in: sellerIds } }, select: { userId: true, displayName: true } }),
      this.settings.get<{ commissionBps?: number }>(MARKET_SETTING, {}),
    ]);
    const who = new Map(people.map((p) => [p.id, p]));
    const label = new Map<string, string>([...listings.map((l) => [l.id, l.title] as [string, string]), ...sellers.map((s) => [s.userId, s.displayName ?? s.userId] as [string, string])]);
    const now = new Date();
    return {
      fallbackBps: terms.commissionBps ?? 0,
      categories: LISTING_CATEGORIES,
      rules: rules.map((r) => ({
        ...r,
        targetLabel: r.targetKey ? (label.get(r.targetKey) ?? r.targetKey) : 'All marketplace sales',
        inForce: r.status === 'ACTIVE' && r.effectiveFrom <= now && (!r.effectiveTo || r.effectiveTo > now),
        requester: who.get(r.requestedBy) ?? null,
        reviewer: r.reviewedBy ? (who.get(r.reviewedBy) ?? null) : null,
      })),
    };
  }

  private async normalizeTarget(scope: CommissionRuleScope, targetKey?: string | null, agreementRef?: string | null) {
    const key = targetKey?.trim() || null;
    if (scope === 'GLOBAL') {
      if (key) throw new BadRequestException({ code: 'TARGET_NOT_ALLOWED', message: 'The global policy has no target.' });
      return null;
    }
    if (!key) throw new BadRequestException({ code: 'TARGET_REQUIRED', message: 'Choose what this rate applies to.' });
    if (scope === 'CATEGORY') {
      const match = LISTING_CATEGORIES.find((c) => c.toLowerCase() === key.toLowerCase());
      if (!match) throw new BadRequestException({ code: 'CATEGORY_INVALID', message: 'Choose a marketplace category.' });
      return match.toLowerCase();
    }
    if (scope === 'PRODUCT') {
      const l = await this.prisma.marketplaceListing.findUnique({ where: { id: key }, select: { id: true } }).catch(() => null);
      if (!l) throw new BadRequestException({ code: 'LISTING_NOT_FOUND', message: 'Listing not found.' });
      return l.id;
    }
    const s = await this.prisma.sellerProfile.findUnique({ where: { userId: key }, select: { userId: true } }).catch(() => null);
    if (!s) throw new BadRequestException({ code: 'SELLER_NOT_FOUND', message: 'Seller not found.' });
    if (!agreementRef?.trim()) throw new BadRequestException({ code: 'AGREEMENT_REQUIRED', message: 'A seller-specific rate needs the signed seller agreement reference.' });
    return s.userId;
  }

  /** Creates a rule version pending a second administrator's approval. */
  async request(actor: AuthenticatedActor, input: RuleInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, COMMISSION_PERMISSION);
    if (!Number.isInteger(input.rateBps) || input.rateBps < 0 || input.rateBps > MAX_BPS) throw new BadRequestException({ code: 'COMMISSION_INVALID', message: 'Commission must be between 0% and 50%, in hundredths of a percent.' });
    if (input.minAffiliateBps != null && (input.scope !== 'CATEGORY' || !Number.isInteger(input.minAffiliateBps) || input.minAffiliateBps < 0 || input.minAffiliateBps > MAX_BPS)) {
      throw new BadRequestException({ code: 'AFFILIATE_MINIMUM_INVALID', message: 'An affiliate minimum applies to category rules only, between 0% and 50%.' });
    }
    const targetKey = await this.normalizeTarget(input.scope, input.targetKey, input.agreementRef);
    const now = new Date();
    const effectiveFrom = input.effectiveFrom ? new Date(input.effectiveFrom) : now;
    const effectiveTo = input.effectiveTo ? new Date(input.effectiveTo) : null;
    if (Number.isNaN(effectiveFrom.getTime()) || effectiveFrom.getTime() < now.getTime() - 60_000) throw new BadRequestException({ code: 'EFFECTIVE_DATE_INVALID', message: 'A rate cannot start in the past; changes apply only to future orders.' });
    if (effectiveTo && (Number.isNaN(effectiveTo.getTime()) || effectiveTo <= effectiveFrom)) throw new BadRequestException({ code: 'EFFECTIVE_DATE_INVALID', message: 'The end must be after the start.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`commission:${input.scope}:${targetKey ?? ''}`}))`;
      const last = await tx.commissionRule.findFirst({ where: { scope: input.scope, targetKey }, orderBy: { version: 'desc' }, select: { version: true } });
      const rule = await tx.commissionRule.create({
        data: { scope: input.scope, targetKey, rateBps: input.rateBps, minAffiliateBps: input.minAffiliateBps ?? null, effectiveFrom, effectiveTo, version: (last?.version ?? 0) + 1, agreementRef: input.agreementRef?.trim() || null, note: input.note.trim(), requestedBy: actor.userId },
      });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'commission.rule.request', targetType: 'commission_rule', targetId: rule.id, afterState: { scope: rule.scope, targetKey, rateBps: rule.rateBps, version: rule.version, effectiveFrom: effectiveFrom.toISOString(), effectiveTo: effectiveTo?.toISOString() ?? null }, reason: rule.note, requestMeta: meta }, tx);
      return rule;
    });
  }

  /**
   * Approval by a different administrator with step-up MFA. Approving closes
   * the target's earlier rules at this rule's start and retires any approved
   * rule that would have started later, so exactly one rule is in force.
   */
  async decide(actor: AuthenticatedActor, id: string, approve: boolean, note: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, COMMISSION_PERMISSION);
    const rule = await this.prisma.commissionRule.findUnique({ where: { id } });
    if (!rule) throw new NotFoundException({ code: 'RULE_NOT_FOUND', message: 'Commission rule not found.' });
    if (rule.requestedBy === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must approve this rate.' });
    assertStepUp(actor);
    return this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`commission:${rule.scope}:${rule.targetKey ?? ''}`}))`;
        const fresh = await tx.commissionRule.findUniqueOrThrow({ where: { id } });
        if (fresh.status !== 'PENDING_APPROVAL') throw new ConflictException({ code: 'RULE_NOT_PENDING', message: 'This rate has already been decided.' });
        const now = new Date();
        if (approve && fresh.effectiveTo && fresh.effectiveTo <= now) throw new ConflictException({ code: 'RULE_EXPIRED', message: 'This rate ended before it was approved. Submit a new one.' });
        const closed: CommissionRule[] = [];
        const effectiveFrom = approve && fresh.effectiveFrom < now ? now : fresh.effectiveFrom;
        if (approve) {
          const others = await tx.commissionRule.findMany({ where: { scope: fresh.scope, targetKey: fresh.targetKey, status: 'ACTIVE', id: { not: id } } });
          for (const o of others) {
            if (o.effectiveFrom >= effectiveFrom) {
              await tx.commissionRule.update({ where: { id: o.id }, data: { status: 'RETIRED', decisionNote: `Superseded by version ${fresh.version}` } });
              closed.push(o);
            } else if (!o.effectiveTo || o.effectiveTo > effectiveFrom) {
              await tx.commissionRule.update({ where: { id: o.id }, data: { effectiveTo: effectiveFrom } });
              closed.push(o);
            }
          }
        }
        const after = await tx.commissionRule.update({ where: { id }, data: { status: approve ? 'ACTIVE' : 'REJECTED', effectiveFrom, reviewedBy: actor.userId, reviewedAt: now, decisionNote: note.trim() } });
        await this.audit.record(
          { actorUserId: actor.userId, actorRole: 'admin', action: approve ? 'commission.rule.approve' : 'commission.rule.reject', targetType: 'commission_rule', targetId: id, beforeState: { status: 'PENDING_APPROVAL' }, afterState: { status: after.status, rateBps: after.rateBps, effectiveFrom: after.effectiveFrom.toISOString(), closed: closed.map((c) => c.id) }, reason: note, requestMeta: meta },
          tx,
        );
        return after;
      },
      { isolationLevel: 'Serializable' },
    );
  }

  /** Commission Calculator: the rule that would apply now and the exact split. Affiliate awards stay off until their funding is approved. */
  async calculate(actorId: string, input: { listingId?: string; sellerId?: string; category?: string; priceMinor: number; currency?: string }) {
    await this.read(actorId);
    if (!Number.isSafeInteger(input.priceMinor) || input.priceMinor < 0) throw new BadRequestException({ code: 'PRICE_INVALID', message: 'Enter a price in minor units (cents).' });
    let ref: ListingRef = { id: '00000000-0000-0000-0000-000000000000', sellerId: input.sellerId ?? '00000000-0000-0000-0000-000000000000', category: input.category ?? null };
    let currency = (input.currency ?? 'USD').toUpperCase();
    if (input.listingId) {
      const l = await this.prisma.marketplaceListing.findUnique({ where: { id: input.listingId }, select: { id: true, sellerId: true, category: true, currency: true } });
      if (!l) throw new NotFoundException({ code: 'LISTING_NOT_FOUND', message: 'Listing not found.' });
      ref = { id: l.id, sellerId: l.sellerId, category: l.category };
      currency = l.currency;
    }
    const rule = await this.resolve(ref);
    const split = allocate(BigInt(input.priceMinor), rule.rateBps);
    return {
      currency,
      priceMinor: String(input.priceMinor),
      rule,
      platformMinor: split.platformMinor.toString(),
      sellerMinor: split.sellerMinor.toString(),
      affiliate: { applied: false, reason: 'Affiliate funding (seller, platform or split) is awaiting business approval.' },
      taxNote: 'Sales tax is added on top of the price at checkout and is not part of this split.',
    };
  }
}
