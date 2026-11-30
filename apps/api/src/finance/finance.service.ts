import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../common/types/request-meta.type';

export type Money = { currency: string; amountMinor: string };
export type Period = { from: Date; to: Date; label: string };

const PAYOUT_THRESHOLD_MINOR = 5000n; // Approved V2 vendor minimum: $50 accumulated eligible earnings.
const MAX_PERIOD_DAYS = 366;

/** Inclusive start month to exclusive end month, UTC. Defaults to the current month. */
export function parsePeriod(from?: string, to?: string, now = new Date()): Period {
  const month = /^\d{4}-\d{2}$/;
  const start = from && month.test(from) ? new Date(`${from}-01T00:00:00Z`) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const lastMonth = to && month.test(to) ? new Date(`${to}-01T00:00:00Z`) : start;
  const end = new Date(Date.UTC(lastMonth.getUTCFullYear(), lastMonth.getUTCMonth() + 1, 1));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) throw new BadRequestException({ code: 'INVALID_PERIOD', message: 'Choose a valid period.' });
  if (end.getTime() - start.getTime() > MAX_PERIOD_DAYS * 86_400_000) throw new BadRequestException({ code: 'INVALID_PERIOD', message: 'A period can cover at most 12 months.' });
  const label = `${start.toISOString().slice(0, 7)}${end.getTime() - start.getTime() > 32 * 86_400_000 ? ` – ${new Date(end.getTime() - 1).toISOString().slice(0, 7)}` : ''}`;
  return { from: start, to: end, label };
}

const money = (rows: { currency: string; minor: bigint | null }[]): Money[] =>
  rows
    .filter((r) => r.minor != null)
    .sort((a, b) => a.currency.localeCompare(b.currency))
    .map((r) => ({ currency: r.currency, amountMinor: (r.minor ?? 0n).toString() }));

/** Adds per-currency lists without ever combining different currencies. */
export function addMoney(...lists: Money[][]): Money[] {
  const m = new Map<string, bigint>();
  for (const l of lists) for (const x of l) m.set(x.currency, (m.get(x.currency) ?? 0n) + BigInt(x.amountMinor));
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, v]) => ({ currency, amountMinor: v.toString() }));
}

/** Monthly recurring revenue of one subscription item: annual prices are normalized to a month (integer division, remainder dropped). */
export function monthlyMinor(amountMinor: bigint, interval: 'MONTHLY' | 'ANNUAL', quantity: number) {
  const total = amountMinor * BigInt(Math.max(1, quantity));
  return interval === 'ANNUAL' ? total / 12n : total;
}

/**
 * Revenue & Financial Management (V12; Master guide §4 "Financial
 * integrity"; AT-047 – AT-049). Every figure comes from this application's
 * authoritative tables in integer minor units, per currency:
 * company revenue (subscriptions + credit sales + net platform commission)
 * is reported separately from marketplace GMV, sales tax collected and
 * seller liabilities, and money is never confused with credit units.
 */
@Injectable()
export class FinanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  private read(actorId: string) {
    return this.rbac.assertGlobalPermission(actorId, 'billing.read');
  }

  private async streams(p: Period) {
    const [subs, credits, creditRefunds, orders, payoutsPaid] = await Promise.all([
      this.prisma.$queryRaw<{ currency: string; minor: bigint; n: bigint }[]>`
        SELECT "currency", SUM("total_minor")::bigint AS minor, COUNT(*)::bigint AS n FROM "invoices"
         WHERE "status" = 'PAID' AND COALESCE("issued_at", "created_at") >= ${p.from} AND COALESCE("issued_at", "created_at") < ${p.to} GROUP BY "currency"`,
      this.prisma.$queryRaw<{ currency: string; minor: bigint; n: bigint; credits: string }[]>`
        SELECT "currency", SUM("amount_minor")::bigint AS minor, COUNT(*)::bigint AS n, SUM("credits")::text AS credits FROM "credit_purchases"
         WHERE "status" IN ('SUCCEEDED', 'REFUNDED') AND "created_at" >= ${p.from} AND "created_at" < ${p.to} GROUP BY "currency"`,
      this.prisma.$queryRaw<{ currency: string; minor: bigint }[]>`
        SELECT "currency", SUM("amount_minor")::bigint AS minor FROM "credit_purchases"
         WHERE "status" = 'REFUNDED' AND "updated_at" >= ${p.from} AND "updated_at" < ${p.to} GROUP BY "currency"`,
      this.prisma.$queryRaw<{ currency: string; gmv: bigint; refunded: bigint; tax: bigint; fee: bigint; fee_net: bigint; n: bigint }[]>`
        SELECT "currency",
               SUM("amount_minor")::bigint AS gmv,
               SUM("refunded_minor")::bigint AS refunded,
               SUM("tax_minor")::bigint AS tax,
               SUM("platform_fee_minor")::bigint AS fee,
               SUM(CASE WHEN "amount_minor" > 0 THEN ("platform_fee_minor" * ("amount_minor" - "refunded_minor")) / "amount_minor" ELSE 0 END)::bigint AS fee_net,
               COUNT(*)::bigint AS n
          FROM "marketplace_orders"
         WHERE "status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') AND "paid_at" >= ${p.from} AND "paid_at" < ${p.to}
         GROUP BY "currency"`,
      this.prisma.$queryRaw<{ currency: string; minor: bigint }[]>`
        SELECT "currency", SUM("amount_minor")::bigint AS minor FROM "seller_payouts" WHERE "status" = 'PAID' AND "paid_at" >= ${p.from} AND "paid_at" < ${p.to} GROUP BY "currency"`,
    ]);
    const subscription = money(subs.map((r) => ({ currency: r.currency, minor: r.minor })));
    const creditSales = money(credits.map((r) => ({ currency: r.currency, minor: r.minor })));
    const creditRefunded = money(creditRefunds.map((r) => ({ currency: r.currency, minor: r.minor })));
    const commission = money(orders.map((r) => ({ currency: r.currency, minor: r.fee_net })));
    return {
      subscription: { collected: subscription, invoices: subs.reduce((n, r) => n + Number(r.n), 0) },
      creditSales: { collected: creditSales, refunded: creditRefunded, purchases: credits.reduce((n, r) => n + Number(r.n), 0), creditsSold: credits.reduce((n, r) => n + Number(r.credits ?? 0), 0) },
      marketplace: {
        orders: orders.reduce((n, r) => n + Number(r.n), 0),
        gmv: money(orders.map((r) => ({ currency: r.currency, minor: r.gmv }))),
        refunded: money(orders.map((r) => ({ currency: r.currency, minor: r.refunded }))),
        netGmv: money(orders.map((r) => ({ currency: r.currency, minor: r.gmv - r.refunded }))),
        taxCollected: money(orders.map((r) => ({ currency: r.currency, minor: r.tax }))),
        commissionGross: money(orders.map((r) => ({ currency: r.currency, minor: r.fee }))),
        commissionNet: commission,
        sellerShareNet: money(orders.map((r) => ({ currency: r.currency, minor: r.gmv - r.refunded - r.fee_net }))),
      },
      payoutsPaid: money(payoutsPaid),
      companyRevenue: addMoney(subscription, creditSales, commission).map((m) => {
        const refunded = creditRefunded.find((r) => r.currency === m.currency);
        return refunded ? { currency: m.currency, amountMinor: (BigInt(m.amountMinor) - BigInt(refunded.amountMinor)).toString() } : m;
      }),
    };
  }

  /** Revenue overview for a period. Company revenue excludes GMV, tax and seller liabilities (AT-048). */
  async overview(actorId: string, from?: string, to?: string) {
    await this.read(actorId);
    const p = parsePeriod(from, to);
    const [streams, liabilities, credits, mrr] = await Promise.all([this.streams(p), this.liabilityTotals(), this.creditUnits(), this.mrr()]);
    return { period: { from: p.from, to: p.to, label: p.label }, asOf: new Date(), ...streams, liabilities, creditUnits: credits, recurring: { mrr: mrr.mrr, arr: mrr.arr, activeSubscriptions: mrr.active } };
  }

  /** Outstanding credit balances are units of service, not money: reported apart from credit-sale collections (AT-049). */
  private async creditUnits() {
    const [balances, lots] = await Promise.all([
      this.prisma.creditWallet.aggregate({ _sum: { balanceCache: true } }),
      this.prisma.$queryRaw<{ source: string; amount: string }[]>`SELECT "source"::text AS source, SUM("amount")::text AS amount FROM "credit_grants" WHERE "expired_at" IS NULL GROUP BY "source"`,
    ]);
    return { outstanding: (balances._sum.balanceCache ?? new Prisma.Decimal(0)).toString(), grantedBySource: lots.map((l) => ({ source: l.source, amount: l.amount })) };
  }

  private async liabilityTotals() {
    const now = new Date();
    const [all, pending, inFlight] = await Promise.all([
      this.prisma.sellerLedgerEntry.groupBy({ by: ['currency'], _sum: { amountMinor: true } }),
      this.prisma.sellerLedgerEntry.groupBy({ by: ['currency'], where: { availableAt: { gt: now } }, _sum: { amountMinor: true } }),
      this.prisma.sellerPayout.groupBy({ by: ['currency'], where: { status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING'] } }, _sum: { amountMinor: true }, _count: true }),
    ]);
    return {
      sellerBalances: money(all.map((r) => ({ currency: r.currency, minor: r._sum.amountMinor }))),
      pendingHold: money(pending.map((r) => ({ currency: r.currency, minor: r._sum.amountMinor }))),
      payoutsInFlight: money(inFlight.map((r) => ({ currency: r.currency, minor: r._sum.amountMinor }))),
      payoutsInFlightCount: inFlight.reduce((n, r) => n + r._count, 0),
    };
  }

  /** MRR/ARR from active subscription items: annual prices normalized to monthly, per currency (AT-047). */
  async mrr() {
    const items = await this.prisma.subscriptionItem.findMany({
      where: { subscription: { status: { in: ['ACTIVE', 'PAST_DUE'] } } },
      select: { quantity: true, planPrice: { select: { amountMinor: true, currency: true, billingInterval: true } }, subscription: { select: { id: true, plan: { select: { code: true, name: true } } } } },
    });
    const byCurrency = new Map<string, bigint>();
    const byPlan = new Map<string, { plan: string; name: string; subscriptions: Set<string>; mrr: Map<string, bigint> }>();
    for (const i of items) {
      const m = monthlyMinor(i.planPrice.amountMinor, i.planPrice.billingInterval, i.quantity);
      byCurrency.set(i.planPrice.currency, (byCurrency.get(i.planPrice.currency) ?? 0n) + m);
      const k = i.subscription.plan.code;
      const e = byPlan.get(k) ?? { plan: k, name: i.subscription.plan.name, subscriptions: new Set<string>(), mrr: new Map<string, bigint>() };
      e.subscriptions.add(i.subscription.id);
      e.mrr.set(i.planPrice.currency, (e.mrr.get(i.planPrice.currency) ?? 0n) + m);
      byPlan.set(k, e);
    }
    const mrr = [...byCurrency.entries()].map(([currency, v]) => ({ currency, amountMinor: v.toString() }));
    return {
      mrr,
      arr: mrr.map((m) => ({ currency: m.currency, amountMinor: (BigInt(m.amountMinor) * 12n).toString() })),
      active: new Set(items.map((i) => i.subscription.id)).size,
      plans: [...byPlan.values()].map((p) => ({ plan: p.plan, name: p.name, subscriptions: p.subscriptions.size, mrr: [...p.mrr.entries()].map(([currency, v]) => ({ currency, amountMinor: v.toString() })) })),
    };
  }

  /** Subscription revenue: MRR/ARR, plan mix, new and churned subscriptions, paid and failed invoices in the period. */
  async subscriptions(actorId: string, from?: string, to?: string) {
    await this.read(actorId);
    const p = parsePeriod(from, to);
    const [recurring, started, canceled, statusMix, invoices] = await Promise.all([
      this.mrr(),
      this.prisma.subscription.count({ where: { createdAt: { gte: p.from, lt: p.to } } }),
      this.prisma.subscription.count({ where: { canceledAt: { gte: p.from, lt: p.to } } }),
      this.prisma.subscription.groupBy({ by: ['status'], _count: true }),
      this.prisma.invoice.groupBy({ by: ['status', 'currency'], where: { createdAt: { gte: p.from, lt: p.to } }, _sum: { totalMinor: true }, _count: true }),
    ]);
    const activeAtStart = await this.prisma.subscription.count({ where: { createdAt: { lt: p.from }, OR: [{ canceledAt: null }, { canceledAt: { gte: p.from } }] } });
    return {
      period: { from: p.from, to: p.to, label: p.label },
      ...recurring,
      movement: { started, canceled, activeAtStart, churnRate: activeAtStart > 0 ? canceled / activeAtStart : null },
      statusMix: statusMix.map((s) => ({ status: s.status, count: s._count })),
      invoices: invoices.map((i) => ({ status: i.status, currency: i.currency, count: i._count, totalMinor: (i._sum.totalMinor ?? 0n).toString() })),
    };
  }

  /** Credit sales (money) and credit consumption (units), kept apart. */
  async creditSales(actorId: string, from?: string, to?: string) {
    await this.read(actorId);
    const p = parsePeriod(from, to);
    const [rows, usage, grants] = await Promise.all([
      this.prisma.creditPurchase.findMany({ where: { createdAt: { gte: p.from, lt: p.to } }, orderBy: { createdAt: 'desc' }, take: 500, select: { id: true, status: true, credits: true, amountMinor: true, currency: true, createdAt: true, workspace: { select: { id: true, name: true } } } }),
      this.prisma.$queryRaw<{ reason: string; total: string }[]>`SELECT "reason"::text AS reason, SUM("delta")::text AS total FROM "credit_ledger" WHERE "created_at" >= ${p.from} AND "created_at" < ${p.to} GROUP BY "reason"`,
      this.prisma.$queryRaw<{ source: string; total: string }[]>`SELECT "source"::text AS source, SUM("amount")::text AS total FROM "credit_grants" WHERE "created_at" >= ${p.from} AND "created_at" < ${p.to} GROUP BY "source"`,
    ]);
    const streams = await this.streams(p);
    return {
      period: { from: p.from, to: p.to, label: p.label },
      collected: streams.creditSales.collected,
      refunded: streams.creditSales.refunded,
      creditsSold: streams.creditSales.creditsSold,
      ledgerByReason: usage,
      grantedBySource: grants,
      purchases: rows.map((r) => ({ ...r, credits: r.credits.toString(), amountMinor: r.amountMinor.toString() })),
    };
  }

  /** Marketplace GMV, refunds, tax, gross and net platform commission per currency, with a monthly series. */
  async marketplace(actorId: string, from?: string, to?: string) {
    await this.read(actorId);
    const p = parsePeriod(from, to);
    const [streams, monthly, categories] = await Promise.all([
      this.streams(p),
      this.prisma.$queryRaw<{ month: string; currency: string; gmv: bigint; fee_net: bigint; n: bigint }[]>`
        SELECT to_char(date_trunc('month', "paid_at"), 'YYYY-MM') AS month, "currency", SUM("amount_minor" - "refunded_minor")::bigint AS gmv,
               SUM(CASE WHEN "amount_minor" > 0 THEN ("platform_fee_minor" * ("amount_minor" - "refunded_minor")) / "amount_minor" ELSE 0 END)::bigint AS fee_net, COUNT(*)::bigint AS n
          FROM "marketplace_orders" WHERE "status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') AND "paid_at" >= ${p.from} AND "paid_at" < ${p.to}
         GROUP BY 1, 2 ORDER BY 1, 2`,
      this.prisma.$queryRaw<{ category: string | null; currency: string; gmv: bigint; fee_net: bigint; n: bigint }[]>`
        SELECT l."category", o."currency", SUM(o."amount_minor" - o."refunded_minor")::bigint AS gmv,
               SUM(CASE WHEN o."amount_minor" > 0 THEN (o."platform_fee_minor" * (o."amount_minor" - o."refunded_minor")) / o."amount_minor" ELSE 0 END)::bigint AS fee_net, COUNT(*)::bigint AS n
          FROM "marketplace_orders" o JOIN "marketplace_listings" l ON l."id" = o."listing_id"
         WHERE o."status" IN ('PAID', 'PARTIALLY_REFUNDED', 'REFUNDED') AND o."paid_at" >= ${p.from} AND o."paid_at" < ${p.to}
         GROUP BY 1, 2 ORDER BY 3 DESC`,
    ]);
    return {
      period: { from: p.from, to: p.to, label: p.label },
      ...streams.marketplace,
      monthly: monthly.map((m) => ({ month: m.month, currency: m.currency, netGmvMinor: m.gmv.toString(), commissionNetMinor: m.fee_net.toString(), orders: Number(m.n) })),
      byCategory: categories.map((c) => ({ category: c.category ?? 'Uncategorized', currency: c.currency, netGmvMinor: c.gmv.toString(), commissionNetMinor: c.fee_net.toString(), orders: Number(c.n) })),
    };
  }

  /**
   * Vendor earnings and liabilities per seller: balance owed, the part still
   * in the hold period, payouts in flight, and $50 payout eligibility.
   * Negative balances (refund after payout) are shown, never hidden.
   */
  async liabilities(actorId: string) {
    await this.read(actorId);
    const now = new Date();
    const [balances, pending, inFlight, sellers, restricted] = await Promise.all([
      this.prisma.sellerLedgerEntry.groupBy({ by: ['sellerId', 'currency'], _sum: { amountMinor: true } }),
      this.prisma.sellerLedgerEntry.groupBy({ by: ['sellerId', 'currency'], where: { availableAt: { gt: now } }, _sum: { amountMinor: true } }),
      this.prisma.sellerPayout.groupBy({ by: ['sellerId', 'currency'], where: { status: { in: ['REQUESTED', 'APPROVED', 'PROCESSING'] } }, _sum: { amountMinor: true } }),
      this.prisma.sellerProfile.findMany({ select: { userId: true, displayName: true, status: true, payoutsEnabled: true, user: { select: { email: true } } } }),
      this.prisma.userRestriction.findMany({ where: { state: 'ACTIVE', action: { in: ['SUSPEND', 'BAN'] }, scope: { in: ['SYSTEM', 'MARKETPLACE'] } }, select: { userId: true, action: true, expiresAt: true } }),
    ]);
    const blocked = new Set(restricted.filter((r) => r.action === 'BAN' || !r.expiresAt || r.expiresAt > now).map((r) => r.userId));
    const profile = new Map(sellers.map((s) => [s.userId, s]));
    const keyOf = (s: string, c: string) => `${s}:${c}`;
    const pend = new Map(pending.map((r) => [keyOf(r.sellerId, r.currency), r._sum.amountMinor ?? 0n]));
    const fly = new Map(inFlight.map((r) => [keyOf(r.sellerId, r.currency), r._sum.amountMinor ?? 0n]));
    const rows = balances.map((b) => {
      const total = b._sum.amountMinor ?? 0n;
      const held = pend.get(keyOf(b.sellerId, b.currency)) ?? 0n;
      const available = total - held;
      const s = profile.get(b.sellerId);
      const reasons: string[] = [];
      if (b.currency !== 'USD') reasons.push('Payouts are in USD only');
      if (available < PAYOUT_THRESHOLD_MINOR) reasons.push('Below the $50 minimum');
      if (!s?.payoutsEnabled) reasons.push('Payout account not verified');
      if (blocked.has(b.sellerId)) reasons.push('Account or marketplace restriction');
      if ((fly.get(keyOf(b.sellerId, b.currency)) ?? 0n) > 0n) reasons.push('A payout is already in progress');
      return {
        sellerId: b.sellerId,
        seller: s?.displayName ?? null,
        email: s?.user.email ?? null,
        status: s?.status ?? null,
        currency: b.currency,
        balanceMinor: total.toString(),
        pendingMinor: held.toString(),
        availableMinor: available.toString(),
        inFlightMinor: (fly.get(keyOf(b.sellerId, b.currency)) ?? 0n).toString(),
        negative: total < 0n,
        eligible: reasons.length === 0,
        reasons,
      };
    });
    rows.sort((a, b) => Number(BigInt(b.balanceMinor) - BigInt(a.balanceMinor)));
    return { asOf: now, thresholdMinor: PAYOUT_THRESHOLD_MINOR.toString(), totals: await this.liabilityTotals(), sellers: rows };
  }

  /** Vendor Earnings Ledger: append-only seller entries, newest first (no edits; corrections are new ADJUSTMENT entries). */
  async sellerLedger(actorId: string, filters: { sellerId?: string; type?: string; from?: string; to?: string }) {
    await this.read(actorId);
    const p = parsePeriod(filters.from, filters.to);
    const types = ['SALE', 'PLATFORM_FEE', 'REFUND', 'PAYOUT', 'PAYOUT_REVERSAL', 'ADJUSTMENT'];
    const where: Prisma.SellerLedgerEntryWhereInput = { createdAt: { gte: p.from, lt: p.to } };
    if (filters.sellerId && /^[0-9a-f-]{36}$/i.test(filters.sellerId)) where.sellerId = filters.sellerId;
    if (filters.type && types.includes(filters.type)) where.type = filters.type as Prisma.SellerLedgerEntryWhereInput['type'];
    const rows = await this.prisma.sellerLedgerEntry.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, include: { seller: { select: { email: true, sellerProfile: { select: { displayName: true } } } } } });
    const totals = await this.prisma.sellerLedgerEntry.groupBy({ by: ['type', 'currency'], where, _sum: { amountMinor: true }, _count: true });
    return {
      period: { from: p.from, to: p.to, label: p.label },
      totals: totals.map((t) => ({ type: t.type, currency: t.currency, count: t._count, amountMinor: (t._sum.amountMinor ?? 0n).toString() })),
      entries: rows.map((r) => ({ id: r.id, sellerId: r.sellerId, seller: r.seller.sellerProfile?.displayName ?? r.seller.email, type: r.type, currency: r.currency, amountMinor: r.amountMinor.toString(), orderId: r.orderId, payoutId: r.payoutId, memo: r.memo, availableAt: r.availableAt, createdAt: r.createdAt })),
    };
  }

  // ── Exports ──────────────────────────────────────────────────────────────

  private static readonly REPORTS = ['subscription-invoices', 'credit-purchases', 'marketplace-orders', 'seller-ledger', 'vendor-payouts'] as const;

  /**
   * CSV export for finance (AT-050). Needs `finance.export`; personal data is
   * minimized to internal IDs and workspace names; every export is audited.
   */
  async exportCsv(actorId: string, report: string, from?: string, to?: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, 'finance.export');
    if (!(FinanceService.REPORTS as readonly string[]).includes(report)) throw new BadRequestException({ code: 'UNKNOWN_REPORT', message: 'Unknown report.' });
    const p = parsePeriod(from, to);
    let header: string[] = [];
    let rows: (string | number | null)[][] = [];
    const range = { gte: p.from, lt: p.to };
    if (report === 'subscription-invoices') {
      const r = await this.prisma.invoice.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, take: 50_000, select: { id: true, providerInvoiceId: true, status: true, currency: true, totalMinor: true, issuedAt: true, createdAt: true, workspaceId: true, workspace: { select: { name: true } } } });
      header = ['invoice_id', 'stripe_invoice', 'status', 'currency', 'total_minor', 'issued_at', 'created_at', 'workspace_id', 'workspace'];
      rows = r.map((x) => [x.id, x.providerInvoiceId, x.status, x.currency, x.totalMinor.toString(), x.issuedAt?.toISOString() ?? null, x.createdAt.toISOString(), x.workspaceId, x.workspace.name]);
    } else if (report === 'credit-purchases') {
      const r = await this.prisma.creditPurchase.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, take: 50_000, select: { id: true, providerPaymentId: true, status: true, credits: true, amountMinor: true, currency: true, createdAt: true, workspaceId: true } });
      header = ['purchase_id', 'stripe_payment', 'status', 'credits', 'currency', 'amount_minor', 'created_at', 'workspace_id'];
      rows = r.map((x) => [x.id, x.providerPaymentId, x.status, x.credits.toString(), x.currency, x.amountMinor.toString(), x.createdAt.toISOString(), x.workspaceId]);
    } else if (report === 'marketplace-orders') {
      const r = await this.prisma.marketplaceOrder.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, take: 50_000, select: { id: true, paymentIntentId: true, status: true, currency: true, amountMinor: true, taxMinor: true, platformFeeMinor: true, refundedMinor: true, paidAt: true, createdAt: true, sellerId: true, buyerId: true, listingId: true } });
      header = ['order_id', 'stripe_payment', 'status', 'currency', 'amount_minor', 'tax_minor', 'platform_fee_minor', 'refunded_minor', 'paid_at', 'created_at', 'seller_id', 'buyer_id', 'listing_id'];
      rows = r.map((x) => [x.id, x.paymentIntentId, x.status, x.currency, x.amountMinor.toString(), x.taxMinor.toString(), x.platformFeeMinor.toString(), x.refundedMinor.toString(), x.paidAt?.toISOString() ?? null, x.createdAt.toISOString(), x.sellerId, x.buyerId, x.listingId]);
    } else if (report === 'seller-ledger') {
      const r = await this.prisma.sellerLedgerEntry.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, take: 50_000, select: { id: true, sellerId: true, type: true, currency: true, amountMinor: true, orderId: true, payoutId: true, caseId: true, availableAt: true, createdAt: true } });
      header = ['entry_id', 'seller_id', 'type', 'currency', 'amount_minor', 'order_id', 'payout_id', 'case_id', 'available_at', 'created_at'];
      rows = r.map((x) => [x.id, x.sellerId, x.type, x.currency, x.amountMinor.toString(), x.orderId, x.payoutId, x.caseId, x.availableAt.toISOString(), x.createdAt.toISOString()]);
    } else {
      const r = await this.prisma.sellerPayout.findMany({ where: { createdAt: range }, orderBy: { createdAt: 'asc' }, take: 50_000, select: { id: true, sellerId: true, status: true, currency: true, amountMinor: true, providerTransferId: true, approvedAt: true, paidAt: true, createdAt: true } });
      header = ['payout_id', 'seller_id', 'status', 'currency', 'amount_minor', 'stripe_transfer', 'approved_at', 'paid_at', 'created_at'];
      rows = r.map((x) => [x.id, x.sellerId, x.status, x.currency, x.amountMinor.toString(), x.providerTransferId, x.approvedAt?.toISOString() ?? null, x.paidAt?.toISOString() ?? null, x.createdAt.toISOString()]);
    }
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'finance.export', targetType: 'report', targetId: null, afterState: { report, from: p.from.toISOString(), to: p.to.toISOString(), rows: rows.length }, requestMeta: meta });
    const cell = (v: string | number | null) => {
      if (v == null) return '';
      const s = String(v);
      // Neutralize spreadsheet formulas and quote when needed.
      const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const csv = [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
    return { filename: `ampliverify-${report}-${p.label.replace(/\s/g, '')}.csv`, csv };
  }
}
