import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PartnerKind, PartnerStatus, Prisma, ReferralProgramStatus } from '@prisma/client';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { StripeEventHooks, StripeHookEvent } from '../billing/stripe-event-hooks';
import { AuthenticatedActor } from '../common/types/actor.type';
import { RequestMeta } from '../common/types/request-meta.type';
import { assertStepUp } from '../common/utils/step-up';

export const PARTNER_PERMISSION = 'partner.manage';
const ATTRIBUTION_WINDOW_DAYS = 30;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export type ApplyInput = { kind: PartnerKind; displayName: string; website?: string | null; country: string; note?: string | null };
export type ProgramInput = { kind: PartnerKind; name: string; rateBps: number; durationMonths?: number | null; holdDays: number; payoutThresholdMinor?: number | null; currency: string; note: string };

const newCode = () => Array.from(randomBytes(8), (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');

/** Partner earning from an eligible amount (excluding tax): rounded down to the minor unit. */
export function partnerEarning(basisMinor: bigint, rateBps: number) {
  return (basisMinor * BigInt(rateBps)) / 10_000n;
}

/**
 * Partnerships & Affiliates (V12). Applications, agreements, referral codes
 * and attribution, versioned programs with two-person activation, and an
 * append-only partner ledger. Subscription referral partners earn only on
 * paid invoices under an ACTIVE program (AT-041). Marketplace affiliate
 * awards wait for the affiliate-funding decision. Partner payouts stay
 * disabled until a program records approved payout terms, and are refused
 * for unsupported countries (AT-042) and below the program threshold (AT-043).
 */
@Injectable()
export class PartnersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly hooks: StripeEventHooks,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.hooks.register((e) => this.handleStripeEvent(e));
  }

  private payoutCountries() {
    const list = (this.config.get<string>('STRIPE_PAYOUT_COUNTRIES') ?? 'US').split(',').map((c) => c.trim().toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
    return list.length ? list : ['US'];
  }

  private async balances(partnerIds: string[]) {
    if (!partnerIds.length) return new Map<string, { currency: string; balanceMinor: string; availableMinor: string; earnedMinor: string }[]>();
    const now = new Date();
    const [all, held, earned] = await Promise.all([
      this.prisma.partnerLedgerEntry.groupBy({ by: ['partnerId', 'currency'], where: { partnerId: { in: partnerIds } }, _sum: { amountMinor: true } }),
      this.prisma.partnerLedgerEntry.groupBy({ by: ['partnerId', 'currency'], where: { partnerId: { in: partnerIds }, availableAt: { gt: now } }, _sum: { amountMinor: true } }),
      this.prisma.partnerLedgerEntry.groupBy({ by: ['partnerId', 'currency'], where: { partnerId: { in: partnerIds }, type: 'EARNING' }, _sum: { amountMinor: true } }),
    ]);
    const out = new Map<string, { currency: string; balanceMinor: string; availableMinor: string; earnedMinor: string }[]>();
    for (const r of all) {
      const h = held.find((x) => x.partnerId === r.partnerId && x.currency === r.currency)?._sum.amountMinor ?? 0n;
      const e = earned.find((x) => x.partnerId === r.partnerId && x.currency === r.currency)?._sum.amountMinor ?? 0n;
      const total = r._sum.amountMinor ?? 0n;
      out.set(r.partnerId, [...(out.get(r.partnerId) ?? []), { currency: r.currency, balanceMinor: total.toString(), availableMinor: (total - h).toString(), earnedMinor: e.toString() }]);
    }
    return out;
  }

  private activeProgram(kind: PartnerKind, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    return db.referralProgram.findFirst({ where: { kind, status: 'ACTIVE' }, orderBy: { version: 'desc' } });
  }

  // ── Customer side ───────────────────────────────────────────────────────

  async apply(userId: string, input: ApplyInput) {
    const country = input.country.trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(country)) throw new BadRequestException({ code: 'COUNTRY_INVALID', message: 'Choose your country.' });
    const existing = await this.prisma.partnerAccount.findUnique({ where: { userId } });
    if (existing) throw new ConflictException({ code: 'ALREADY_APPLIED', message: 'You already have a partner application.' });
    const acc = await this.prisma.partnerAccount.create({ data: { userId, kind: input.kind, displayName: input.displayName.trim().slice(0, 120), website: input.website?.trim() || null, country, code: newCode(), applicationNote: input.note?.trim() || null } });
    await this.audit.record({ actorUserId: userId, action: 'partner.apply', targetType: 'partner_account', targetId: acc.id, afterState: { kind: acc.kind, country } });
    return this.mine(userId);
  }

  async mine(userId: string) {
    const acc = await this.prisma.partnerAccount.findUnique({ where: { userId } });
    if (!acc) return null;
    const [bal, referrals, program] = await Promise.all([this.balances([acc.id]), this.prisma.partnerReferral.count({ where: { partnerId: acc.id } }), this.activeProgram(acc.kind)]);
    return {
      id: acc.id,
      kind: acc.kind,
      status: acc.status,
      displayName: acc.displayName,
      country: acc.country,
      code: acc.status === 'APPROVED' ? acc.code : null,
      agreementSigned: !!acc.agreementSignedAt,
      decisionNote: acc.status === 'REJECTED' ? acc.decisionNote : null,
      referrals,
      balances: bal.get(acc.id) ?? [],
      program: program ? { name: program.name, rateBps: program.rateBps, durationMonths: program.durationMonths, holdDays: program.holdDays } : null,
      payouts: { enabled: program?.payoutThresholdMinor != null, thresholdMinor: program?.payoutThresholdMinor?.toString() ?? null, countrySupported: this.payoutCountries().includes(acc.country) },
    };
  }

  /** Attribution after sign-up from a partner link: new accounts only, once, never self-referral. */
  async attribute(userId: string, code: string) {
    const partner = await this.prisma.partnerAccount.findUnique({ where: { code: code.trim().toUpperCase() } });
    if (!partner || partner.status !== 'APPROVED' || !partner.agreementSignedAt) return { attributed: false };
    if (partner.userId === userId) return { attributed: false };
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { createdAt: true } });
    if (!user || Date.now() - user.createdAt.getTime() > ATTRIBUTION_WINDOW_DAYS * 86_400_000) return { attributed: false };
    try {
      await this.prisma.partnerReferral.create({ data: { partnerId: partner.id, referredUserId: userId, source: 'link' } });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { attributed: false };
      throw e;
    }
    await this.audit.record({ actorUserId: userId, action: 'partner.referral.attribute', targetType: 'partner_account', targetId: partner.id });
    return { attributed: true };
  }

  async requestPayout(userId: string) {
    const acc = await this.prisma.partnerAccount.findUnique({ where: { userId } });
    if (!acc || acc.status !== 'APPROVED') throw new ForbiddenException({ code: 'PARTNER_NOT_APPROVED', message: 'Your partner account is not approved.' });
    if (!this.payoutCountries().includes(acc.country)) throw new ForbiddenException({ code: 'PAYOUT_COUNTRY_UNSUPPORTED', message: 'Partner payouts are not available in your country yet. Our team will review your account manually.' });
    const program = await this.activeProgram(acc.kind);
    if (program?.payoutThresholdMinor == null) throw new ConflictException({ code: 'PARTNER_PAYOUTS_NOT_APPROVED', message: 'Partner payouts open once the program payout terms are approved. Your earnings stay recorded.' });
    const available = BigInt((await this.balances([acc.id])).get(acc.id)?.find((b) => b.currency === program.currency)?.availableMinor ?? '0');
    if (available < program.payoutThresholdMinor) throw new BadRequestException({ code: 'BELOW_THRESHOLD', message: 'Your available earnings are below the program payout minimum.' });
    throw new ServiceUnavailableException({ code: 'PARTNER_PAYOUT_RAIL_NOT_CONFIGURED', message: 'Partner payouts are not connected to a payment provider yet.' });
  }

  // ── Stripe: referral earnings on paid invoices ─────────────────────────

  async handleStripeEvent(event: StripeHookEvent): Promise<boolean> {
    if (event.type !== 'invoice.paid') return false;
    const obj = event.data.object as Record<string, unknown> & { id: string };
    const invoice = await this.prisma.invoice.findUnique({ where: { providerInvoiceId: obj.id }, include: { workspace: { select: { createdBy: true } } } });
    if (!invoice || invoice.status !== 'PAID') return false;
    const referral = await this.prisma.partnerReferral.findUnique({ where: { referredUserId: invoice.workspace.createdBy }, include: { partner: true } });
    if (!referral || referral.partner.kind !== 'REFERRAL' || referral.partner.status !== 'APPROVED') return false;
    const program = await this.activeProgram('REFERRAL');
    if (!program || program.currency !== invoice.currency) return false;
    const paidAt = invoice.issuedAt ?? invoice.createdAt;
    if (program.durationMonths != null) {
      const end = new Date(referral.attributedAt);
      end.setUTCMonth(end.getUTCMonth() + program.durationMonths);
      if (paidAt > end) return false;
    } else {
      const prior = await this.prisma.partnerLedgerEntry.count({ where: { partnerId: referral.partnerId, type: 'EARNING', sourceType: 'invoice', memo: { startsWith: `referral:${referral.id}` } } });
      if (prior > 0) return false;
    }
    const basisRaw = obj.total_excluding_tax ?? obj.subtotal ?? null;
    const basis = basisRaw != null ? BigInt(Number(basisRaw)) : invoice.totalMinor;
    const amount = partnerEarning(basis, program.rateBps);
    if (amount <= 0n) return false;
    await this.prisma.partnerLedgerEntry.upsert({
      where: { idempotencyKey: `referral-earning:${invoice.id}` },
      create: { partnerId: referral.partnerId, type: 'EARNING', amountMinor: amount, currency: invoice.currency, programId: program.id, sourceType: 'invoice', sourceId: invoice.id, idempotencyKey: `referral-earning:${invoice.id}`, availableAt: new Date(Date.now() + program.holdDays * 86_400_000), memo: `referral:${referral.id} · program v${program.version}` },
      update: {},
    });
    return true;
  }

  // ── Admin ──────────────────────────────────────────────────────────────

  private async canRead(actorId: string) {
    if ((await this.rbac.hasPermission(actorId, PARTNER_PERMISSION)) || (await this.rbac.hasPermission(actorId, 'billing.read'))) return;
    throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You do not have permission to view partners.' });
  }

  async directory(actorId: string, status?: string) {
    await this.canRead(actorId);
    const where: Prisma.PartnerAccountWhereInput = status && (Object.values(PartnerStatus) as string[]).includes(status) ? { status: status as PartnerStatus } : {};
    const rows = await this.prisma.partnerAccount.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, include: { _count: { select: { referrals: true } } } });
    const [bal, users] = await Promise.all([this.balances(rows.map((r) => r.id)), this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, email: true } })]);
    const email = new Map(users.map((u) => [u.id, u.email]));
    const countries = this.payoutCountries();
    return rows.map((r) => ({
      id: r.id,
      userId: r.userId,
      email: email.get(r.userId) ?? null,
      kind: r.kind,
      status: r.status,
      displayName: r.displayName,
      website: r.website,
      country: r.country,
      payoutCountrySupported: countries.includes(r.country),
      code: r.code,
      applicationNote: r.applicationNote,
      agreementRef: r.agreementRef,
      agreementVersion: r.agreementVersion,
      agreementSignedAt: r.agreementSignedAt,
      decisionNote: r.decisionNote,
      decidedAt: r.decidedAt,
      createdAt: r.createdAt,
      referrals: r._count.referrals,
      balances: bal.get(r.id) ?? [],
    }));
  }

  async decide(actor: AuthenticatedActor, id: string, input: { decision: 'APPROVE' | 'REJECT' | 'SUSPEND'; note: string; agreementRef?: string; agreementVersion?: string }, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, PARTNER_PERMISSION);
    const acc = await this.prisma.partnerAccount.findUnique({ where: { id } });
    if (!acc) throw new NotFoundException({ code: 'PARTNER_NOT_FOUND', message: 'Partner not found.' });
    if (acc.userId === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'You cannot decide your own partner account.' });
    const allowed = input.decision === 'SUSPEND' ? acc.status === 'APPROVED' : acc.status === 'APPLIED' || (input.decision === 'APPROVE' && acc.status === 'SUSPENDED');
    if (!allowed) throw new ConflictException({ code: 'WRONG_STATE', message: 'This partner cannot move to that status.' });
    if (input.decision === 'APPROVE' && (!input.agreementRef?.trim() || !input.agreementVersion?.trim())) throw new BadRequestException({ code: 'AGREEMENT_REQUIRED', message: 'Record the signed partner agreement and its version.' });
    const status: PartnerStatus = input.decision === 'APPROVE' ? 'APPROVED' : input.decision === 'REJECT' ? 'REJECTED' : 'SUSPENDED';
    const after = await this.prisma.partnerAccount.update({
      where: { id },
      data: { status, decisionNote: input.note.trim(), decidedBy: actor.userId, decidedAt: new Date(), ...(input.decision === 'APPROVE' ? { agreementRef: input.agreementRef!.trim(), agreementVersion: input.agreementVersion!.trim(), agreementSignedAt: acc.agreementSignedAt ?? new Date() } : {}) },
    });
    await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: `partner.${input.decision.toLowerCase()}`, targetType: 'partner_account', targetId: id, beforeState: { status: acc.status }, afterState: { status, agreementRef: after.agreementRef }, reason: input.note, requestMeta: meta });
    return after;
  }

  async programs(actorId: string) {
    await this.canRead(actorId);
    const rows = await this.prisma.referralProgram.findMany({ orderBy: [{ kind: 'asc' }, { version: 'desc' }], take: 200 });
    return rows.map((r) => ({ ...r, payoutThresholdMinor: r.payoutThresholdMinor?.toString() ?? null }));
  }

  async requestProgram(actor: AuthenticatedActor, input: ProgramInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, PARTNER_PERMISSION);
    if (!Number.isInteger(input.rateBps) || input.rateBps < 0 || input.rateBps > 5000) throw new BadRequestException({ code: 'RATE_INVALID', message: 'Rate must be between 0% and 50%.' });
    if (input.durationMonths != null && (!Number.isInteger(input.durationMonths) || input.durationMonths < 1 || input.durationMonths > 60)) throw new BadRequestException({ code: 'DURATION_INVALID', message: 'Duration must be 1–60 months, or empty for the first invoice only.' });
    if (!Number.isInteger(input.holdDays) || input.holdDays < 0 || input.holdDays > 180) throw new BadRequestException({ code: 'HOLD_INVALID', message: 'Hold must be 0–180 days.' });
    if (input.payoutThresholdMinor != null && (!Number.isSafeInteger(input.payoutThresholdMinor) || input.payoutThresholdMinor < 0)) throw new BadRequestException({ code: 'THRESHOLD_INVALID', message: 'Enter the payout minimum in minor units.' });
    const currency = input.currency.toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) throw new BadRequestException({ code: 'CURRENCY_INVALID', message: 'Enter a 3-letter currency code.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`program:${input.kind}`}))`;
      const last = await tx.referralProgram.findFirst({ where: { kind: input.kind }, orderBy: { version: 'desc' }, select: { version: true } });
      const p = await tx.referralProgram.create({ data: { kind: input.kind, name: input.name.trim(), rateBps: input.rateBps, durationMonths: input.durationMonths ?? null, holdDays: input.holdDays, payoutThresholdMinor: input.payoutThresholdMinor != null ? BigInt(input.payoutThresholdMinor) : null, currency, version: (last?.version ?? 0) + 1, note: input.note.trim(), requestedBy: actor.userId } });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'partner.program.request', targetType: 'referral_program', targetId: p.id, afterState: { kind: p.kind, rateBps: p.rateBps, durationMonths: p.durationMonths, holdDays: p.holdDays, payoutThresholdMinor: p.payoutThresholdMinor?.toString() ?? null, version: p.version }, reason: p.note, requestMeta: meta }, tx);
      return { ...p, payoutThresholdMinor: p.payoutThresholdMinor?.toString() ?? null };
    });
  }

  async decideProgram(actor: AuthenticatedActor, id: string, approve: boolean, note: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, PARTNER_PERMISSION);
    const p = await this.prisma.referralProgram.findUnique({ where: { id } });
    if (!p) throw new NotFoundException({ code: 'PROGRAM_NOT_FOUND', message: 'Program not found.' });
    if (p.requestedBy === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must approve this program.' });
    assertStepUp(actor);
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`program:${p.kind}`}))`;
      // One ACTIVE program per kind (unique index): retire the current one first; a failed decision rolls this back.
      if (approve) await tx.referralProgram.updateMany({ where: { kind: p.kind, status: 'ACTIVE', id: { not: id } }, data: { status: 'RETIRED' as ReferralProgramStatus } });
      const moved = await tx.referralProgram.updateMany({ where: { id, status: 'PENDING_APPROVAL' }, data: { status: approve ? 'ACTIVE' : 'REJECTED', reviewedBy: actor.userId, reviewedAt: new Date(), decisionNote: note.trim() } });
      if (moved.count !== 1) throw new ConflictException({ code: 'PROGRAM_NOT_PENDING', message: 'This program has already been decided.' });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: approve ? 'partner.program.approve' : 'partner.program.reject', targetType: 'referral_program', targetId: id, reason: note, requestMeta: meta }, tx);
      const after = await tx.referralProgram.findUniqueOrThrow({ where: { id } });
      return { ...after, payoutThresholdMinor: after.payoutThresholdMinor?.toString() ?? null };
    });
  }

  async ledger(actorId: string, filters: { partnerId?: string; type?: string }) {
    await this.canRead(actorId);
    const where: Prisma.PartnerLedgerEntryWhereInput = {};
    if (filters.partnerId && /^[0-9a-f-]{36}$/i.test(filters.partnerId)) where.partnerId = filters.partnerId;
    if (filters.type && ['EARNING', 'REVERSAL', 'PAYOUT', 'PAYOUT_REVERSAL', 'ADJUSTMENT'].includes(filters.type)) where.type = filters.type as Prisma.PartnerLedgerEntryWhereInput['type'];
    const rows = await this.prisma.partnerLedgerEntry.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, include: { partner: { select: { displayName: true, kind: true } } } });
    const reversed = new Set((await this.prisma.partnerLedgerEntry.findMany({ where: { type: 'REVERSAL', sourceType: 'partner_ledger', sourceId: { in: rows.map((r) => r.id) } }, select: { sourceId: true } })).map((r) => r.sourceId));
    return rows.map((r) => ({ ...r, amountMinor: r.amountMinor.toString(), reversed: reversed.has(r.id) }));
  }

  /** Reversal of an earning (refund, chargeback, fraud): a new negative entry, never an edit. */
  async reverse(actor: AuthenticatedActor, entryId: string, reason: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, PARTNER_PERMISSION);
    const e = await this.prisma.partnerLedgerEntry.findUnique({ where: { id: entryId }, include: { partner: { select: { userId: true } } } });
    if (!e) throw new NotFoundException({ code: 'ENTRY_NOT_FOUND', message: 'Ledger entry not found.' });
    if (e.type !== 'EARNING') throw new BadRequestException({ code: 'NOT_REVERSIBLE', message: 'Only earnings can be reversed.' });
    if (e.partner.userId === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'You cannot reverse your own earnings.' });
    const key = `reversal:${e.id}`;
    if (await this.prisma.partnerLedgerEntry.findUnique({ where: { idempotencyKey: key } })) throw new ConflictException({ code: 'ALREADY_REVERSED', message: 'This earning was already reversed.' });
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.partnerLedgerEntry.create({ data: { partnerId: e.partnerId, type: 'REVERSAL', amountMinor: -e.amountMinor, currency: e.currency, programId: e.programId, sourceType: 'partner_ledger', sourceId: e.id, idempotencyKey: key, memo: reason.trim().slice(0, 500), createdBy: actor.userId } });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'partner.earning.reverse', targetType: 'partner_ledger', targetId: e.id, afterState: { reversalId: r.id, amountMinor: r.amountMinor.toString() }, reason, requestMeta: meta }, tx);
      return { ...r, amountMinor: r.amountMinor.toString() };
    });
  }

  /** Partner liabilities per currency, apart from vendor earnings. */
  async report(actorId: string) {
    await this.canRead(actorId);
    const [byType, statusMix, referrals] = await Promise.all([
      this.prisma.partnerLedgerEntry.groupBy({ by: ['type', 'currency'], _sum: { amountMinor: true }, _count: true }),
      this.prisma.partnerAccount.groupBy({ by: ['status', 'kind'], _count: true }),
      this.prisma.partnerReferral.count(),
    ]);
    const liability = new Map<string, bigint>();
    for (const r of byType) liability.set(r.currency, (liability.get(r.currency) ?? 0n) + (r._sum.amountMinor ?? 0n));
    return {
      byType: byType.map((r) => ({ type: r.type, currency: r.currency, count: r._count, amountMinor: (r._sum.amountMinor ?? 0n).toString() })),
      liabilities: [...liability.entries()].map(([currency, v]) => ({ currency, amountMinor: v.toString() })),
      partners: statusMix.map((s) => ({ status: s.status, kind: s.kind, count: s._count })),
      referrals,
    };
  }
}
