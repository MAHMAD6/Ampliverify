import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, ReconciliationCaseStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { StripeClient } from '../billing/stripe.client';
import { RequestMeta } from '../common/types/request-meta.type';
import { parsePeriod } from './finance.service';

export const RECONCILE_QUEUE = 'finance.reconcile';
const MAX_PAGES = 50; // 5,000 provider objects per stream per run.
const MAX_LOOKUPS = 200; // Individual lookups for internal records the period listing did not return.

type StripeList<T> = { data: T[]; has_more: boolean };
type StripeInvoice = { id: string; status: string; currency: string; amount_paid: number; total: number; created: number };
type StripePI = { id: string; status: string; currency: string; amount: number; amount_received: number; created: number; invoice?: string | null; latest_charge?: { amount_refunded?: number } | string | null };

type NewCase = Omit<Prisma.ReconciliationCaseCreateManyInput, 'runId'>;

/**
 * Unified Reconciliation Center (V12; AT-045, AT-046, AT-067). A run lists the
 * period's Stripe invoices and PaymentIntents and compares them with this
 * application's invoices, credit purchases and marketplace orders. Every
 * difference becomes a case for a finance administrator to investigate and
 * resolve with a note; nothing is changed automatically. Without a
 * configured Stripe connection the run is refused (fail closed), never
 * reported as "reconciled".
 */
@Injectable()
export class ReconciliationService implements OnModuleInit {
  private readonly log = new Logger(ReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly stripe: StripeClient,
  ) {}

  onModuleInit() {
    this.jobs.register(RECONCILE_QUEUE, async (payload) => this.process(String(payload.runId)));
  }

  async start(actorId: string, from?: string, to?: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, 'finance.reconcile');
    if (!this.stripe.configured) {
      throw new ServiceUnavailableException({ code: 'RECONCILIATION_SOURCE_UNAVAILABLE', message: 'Stripe is not connected, so payments cannot be reconciled. Nothing has been marked as reconciled.' });
    }
    const p = parsePeriod(from, to);
    const run = await this.prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('finance.reconcile'))`;
        const busy = await tx.reconciliationRun.findFirst({ where: { status: { in: ['QUEUED', 'RUNNING'] } }, select: { id: true } });
        if (busy) throw new ConflictException({ code: 'RECONCILIATION_RUNNING', message: 'A reconciliation run is already in progress.' });
        const r = await tx.reconciliationRun.create({ data: { periodStart: p.from, periodEnd: p.to, startedBy: actorId } });
        await this.jobs.enqueue(RECONCILE_QUEUE, { runId: r.id }, { jobKey: `reconcile:${r.id}` }, tx);
        await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'finance.reconcile.start', targetType: 'reconciliation_run', targetId: r.id, afterState: { from: p.from.toISOString(), to: p.to.toISOString() }, requestMeta: meta }, tx);
        return r;
      },
      { isolationLevel: 'Serializable' },
    );
    return run;
  }

  private async list<T extends { id: string }>(path: string, params: Record<string, unknown>) {
    const out: T[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await this.stripe.request<StripeList<T>>('GET', path, { ...(params as object), limit: 100, ...(after ? { starting_after: after } : {}) } as never);
      out.push(...res.data);
      if (!res.has_more || res.data.length === 0) return { items: out, truncated: false };
      after = res.data[res.data.length - 1].id;
    }
    return { items: out, truncated: true };
  }

  /** Job body. Failures mark the run FAILED with the reason; partial cases are not kept. */
  async process(runId: string) {
    const run = await this.prisma.reconciliationRun.findUnique({ where: { id: runId } });
    if (!run || run.status === 'COMPLETED' || run.status === 'FAILED') return;
    await this.prisma.reconciliationRun.update({ where: { id: runId }, data: { status: 'RUNNING' } });
    try {
      const { cases, summary } = await this.compare(run.periodStart, run.periodEnd);
      await this.prisma.$transaction(async (tx) => {
        if (cases.length) await tx.reconciliationCase.createMany({ data: cases.map((c) => ({ ...c, runId })) });
        await tx.reconciliationRun.update({ where: { id: runId }, data: { status: 'COMPLETED', completedAt: new Date(), summary: summary as Prisma.InputJsonValue } });
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.log.warn(`Reconciliation ${runId} failed: ${message}`);
      await this.prisma.reconciliationRun.update({ where: { id: runId }, data: { status: 'FAILED', completedAt: new Date(), error: message.slice(0, 500) } });
    }
  }

  async compare(from: Date, to: Date) {
    const created = { gte: Math.floor(from.getTime() / 1000), lt: Math.floor(to.getTime() / 1000) };
    const cases: NewCase[] = [];

    // ── Subscription invoices ───────────────────────────────────────────────
    const inv = await this.list<StripeInvoice>('/invoices', { created });
    const providerInv = new Map(inv.items.map((i) => [i.id, i]));
    const internalInv = await this.prisma.invoice.findMany({
      where: { OR: [{ providerInvoiceId: { in: [...providerInv.keys()] } }, { createdAt: { gte: from, lt: to } }] },
      select: { id: true, providerInvoiceId: true, status: true, currency: true, totalMinor: true },
    });
    const internalByRef = new Map(internalInv.map((i) => [i.providerInvoiceId, i]));
    let invMatched = 0;
    for (const s of inv.items) {
      if (s.status === 'draft') continue;
      const i = internalByRef.get(s.id);
      const currency = s.currency.toUpperCase();
      if (!i) {
        cases.push({ stream: 'subscription', kind: 'MISSING_INTERNAL', providerRef: s.id, internalRef: null, currency, providerAmountMinor: BigInt(s.total), internalAmountMinor: null, detail: `Stripe invoice (${s.status}) has no matching invoice record here.` });
        continue;
      }
      const issues: string[] = [];
      if (i.currency !== currency) issues.push(`currency ${i.currency} here vs ${currency} in Stripe`);
      if (i.totalMinor !== BigInt(s.total)) issues.push('total differs');
      if (i.status.toLowerCase() !== s.status) issues.push(`status ${i.status} here vs ${s.status} in Stripe`);
      if (issues.length) cases.push({ stream: 'subscription', kind: i.totalMinor !== BigInt(s.total) ? 'AMOUNT_MISMATCH' : 'STATUS_MISMATCH', providerRef: s.id, internalRef: i.id, currency, providerAmountMinor: BigInt(s.total), internalAmountMinor: i.totalMinor, detail: issues.join('; ') });
      else invMatched++;
    }
    let lookups = 0;
    for (const i of internalInv) {
      if (providerInv.has(i.providerInvoiceId) || i.status === 'DRAFT') continue;
      if (lookups++ >= MAX_LOOKUPS) break;
      const s = await this.stripe.request<StripeInvoice>('GET', `/invoices/${encodeURIComponent(i.providerInvoiceId)}`).catch(() => null);
      if (!s) cases.push({ stream: 'subscription', kind: 'MISSING_PROVIDER', providerRef: i.providerInvoiceId, internalRef: i.id, currency: i.currency, providerAmountMinor: null, internalAmountMinor: i.totalMinor, detail: 'Invoice recorded here was not found in Stripe.' });
      else if (BigInt(s.total) !== i.totalMinor || s.status !== i.status.toLowerCase()) cases.push({ stream: 'subscription', kind: BigInt(s.total) !== i.totalMinor ? 'AMOUNT_MISMATCH' : 'STATUS_MISMATCH', providerRef: s.id, internalRef: i.id, currency: i.currency, providerAmountMinor: BigInt(s.total), internalAmountMinor: i.totalMinor, detail: `status ${i.status} here vs ${s.status} in Stripe` });
      else invMatched++;
    }

    // ── One-off payments: credit purchases and marketplace orders ───────────
    const pis = await this.list<StripePI>('/payment_intents', { created, expand: ['data.latest_charge'] });
    const succeeded = pis.items.filter((p) => p.status === 'succeeded' && !p.invoice);
    const ids = succeeded.map((p) => p.id);
    const [purchases, orders] = await Promise.all([
      this.prisma.creditPurchase.findMany({ where: { OR: [{ providerPaymentId: { in: ids } }, { createdAt: { gte: from, lt: to }, status: { in: ['SUCCEEDED', 'REFUNDED'] } }] }, select: { id: true, providerPaymentId: true, status: true, amountMinor: true, currency: true } }),
      this.prisma.marketplaceOrder.findMany({ where: { OR: [{ paymentIntentId: { in: ids } }, { paidAt: { gte: from, lt: to } }] }, select: { id: true, paymentIntentId: true, status: true, amountMinor: true, taxMinor: true, refundedMinor: true, currency: true } }),
    ]);
    const purchaseByPi = new Map(purchases.map((p) => [p.providerPaymentId, p]));
    const orderByPi = new Map(orders.filter((o) => o.paymentIntentId).map((o) => [o.paymentIntentId!, o]));
    let creditMatched = 0;
    let orderMatched = 0;
    const refundedOf = (p: StripePI) => (p.latest_charge && typeof p.latest_charge === 'object' ? (p.latest_charge.amount_refunded ?? 0) : 0);
    for (const p of succeeded) {
      const currency = p.currency.toUpperCase();
      const received = BigInt(p.amount_received);
      const purchase = purchaseByPi.get(p.id);
      const order = orderByPi.get(p.id);
      if (purchase) {
        const issues: string[] = [];
        if (purchase.amountMinor !== received) issues.push('amount differs');
        if (purchase.currency !== currency) issues.push(`currency ${purchase.currency} here vs ${currency} in Stripe`);
        if (purchase.status !== 'SUCCEEDED' && purchase.status !== 'REFUNDED') issues.push(`purchase is ${purchase.status} here but the payment succeeded in Stripe`);
        if (refundedOf(p) > 0 && purchase.status !== 'REFUNDED') issues.push('Stripe shows a refund that is not recorded here');
        if (issues.length) cases.push({ stream: 'credits', kind: purchase.amountMinor !== received ? 'AMOUNT_MISMATCH' : 'STATUS_MISMATCH', providerRef: p.id, internalRef: purchase.id, currency, providerAmountMinor: received, internalAmountMinor: purchase.amountMinor, detail: issues.join('; ') });
        else creditMatched++;
      } else if (order) {
        const expected = order.amountMinor + order.taxMinor;
        const issues: string[] = [];
        if (expected !== received) issues.push('amount (price + tax) differs');
        if (order.currency !== currency) issues.push(`currency ${order.currency} here vs ${currency} in Stripe`);
        if (!['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(order.status)) issues.push(`order is ${order.status} here but the payment succeeded in Stripe`);
        if (refundedOf(p) > 0 && order.refundedMinor === 0n) issues.push('Stripe shows a refund that is not recorded here');
        if (issues.length) cases.push({ stream: 'marketplace', kind: expected !== received ? 'AMOUNT_MISMATCH' : 'STATUS_MISMATCH', providerRef: p.id, internalRef: order.id, currency, providerAmountMinor: received, internalAmountMinor: expected, detail: issues.join('; ') });
        else orderMatched++;
      } else {
        cases.push({ stream: 'payments', kind: 'MISSING_INTERNAL', providerRef: p.id, internalRef: null, currency, providerAmountMinor: received, internalAmountMinor: null, detail: 'Successful Stripe payment with no matching credit purchase or marketplace order.' });
      }
    }
    const seen = new Set(ids);
    lookups = 0;
    const missingProvider = async (stream: string, ref: string | null, internalId: string, currency: string, amount: bigint) => {
      if (!ref) {
        cases.push({ stream, kind: 'MISSING_PROVIDER', providerRef: null, internalRef: internalId, currency, providerAmountMinor: null, internalAmountMinor: amount, detail: 'Recorded as paid here without a Stripe payment reference.' });
        return;
      }
      if (lookups++ >= MAX_LOOKUPS) return;
      const s = await this.stripe.request<StripePI>('GET', `/payment_intents/${encodeURIComponent(ref)}`).catch(() => null);
      if (!s || s.status !== 'succeeded') cases.push({ stream, kind: 'MISSING_PROVIDER', providerRef: ref, internalRef: internalId, currency, providerAmountMinor: s ? BigInt(s.amount_received) : null, internalAmountMinor: amount, detail: s ? `Stripe payment is ${s.status}.` : 'Payment recorded here was not found in Stripe.' });
      else if (BigInt(s.amount_received) !== amount) cases.push({ stream, kind: 'AMOUNT_MISMATCH', providerRef: ref, internalRef: internalId, currency, providerAmountMinor: BigInt(s.amount_received), internalAmountMinor: amount, detail: 'amount differs' });
      else if (stream === 'credits') creditMatched++;
      else orderMatched++;
    };
    for (const p of purchases) if (!seen.has(p.providerPaymentId)) await missingProvider('credits', p.providerPaymentId, p.id, p.currency, p.amountMinor);
    for (const o of orders) if (!o.paymentIntentId || !seen.has(o.paymentIntentId)) await missingProvider('marketplace', o.paymentIntentId, o.id, o.currency, o.amountMinor + o.taxMinor);

    const by = (stream: string) => cases.filter((c) => c.stream === stream).length;
    return {
      cases,
      summary: {
        subscription: { provider: inv.items.length, matched: invMatched, cases: by('subscription'), truncated: inv.truncated },
        credits: { matched: creditMatched, cases: by('credits') },
        marketplace: { matched: orderMatched, cases: by('marketplace') },
        payments: { provider: pis.items.length, unmatched: by('payments'), truncated: pis.truncated },
        totalCases: cases.length,
      },
    };
  }

  async runs(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, 'billing.read');
    return this.prisma.reconciliationRun.findMany({ orderBy: { createdAt: 'desc' }, take: 30, include: { _count: { select: { cases: true } } } });
  }

  async cases(actorId: string, status?: string, runId?: string) {
    await this.rbac.assertGlobalPermission(actorId, 'billing.read');
    const where: Prisma.ReconciliationCaseWhereInput = {};
    if (status && (Object.values(ReconciliationCaseStatus) as string[]).includes(status)) where.status = status as ReconciliationCaseStatus;
    if (runId) where.runId = runId;
    const rows = await this.prisma.reconciliationCase.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500 });
    return rows.map((r) => ({ ...r, providerAmountMinor: r.providerAmountMinor?.toString() ?? null, internalAmountMinor: r.internalAmountMinor?.toString() ?? null }));
  }

  /** A case is investigated or resolved with a note. Resolving never edits the underlying records. */
  async updateCase(actorId: string, id: string, input: { status: 'INVESTIGATING' | 'RESOLVED'; note?: string }, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, 'finance.reconcile');
    const note = input.note?.trim() ?? '';
    if (input.status === 'RESOLVED' && note.length < 5) throw new BadRequestException({ code: 'NOTE_REQUIRED', message: 'Explain how the difference was resolved.' });
    const before = await this.prisma.reconciliationCase.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Case not found.' });
    if (before.status === 'RESOLVED') throw new ConflictException({ code: 'ALREADY_RESOLVED', message: 'This case is already resolved.' });
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.reconciliationCase.update({
        where: { id },
        data: input.status === 'RESOLVED' ? { status: 'RESOLVED', resolutionNote: note, resolvedBy: actorId, resolvedAt: new Date() } : { status: 'INVESTIGATING', resolutionNote: note || before.resolutionNote },
      });
      await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: `finance.reconcile.case.${input.status.toLowerCase()}`, targetType: 'reconciliation_case', targetId: id, beforeState: { status: before.status }, afterState: { status: after.status, note }, requestMeta: meta }, tx);
      return { ...after, providerAmountMinor: after.providerAmountMinor?.toString() ?? null, internalAmountMinor: after.internalAmountMinor?.toString() ?? null };
    });
  }
}
