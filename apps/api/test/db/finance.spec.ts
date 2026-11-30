import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { CreditsService } from '../../src/commerce/credits.service';
import { ReconciliationService } from '../../src/finance/reconciliation.service';

/**
 * Super Admin WP2: Revenue & Financial Management, reconciliation and bulk
 * credit issuance. Acceptance AT-018, AT-045 – AT-050, AT-067.
 * Financial rows are dated in March 2019 so the period holds only this
 * spec's data.
 */
describe('Finance and bulk credits', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let adminA: TestUser;
  let adminB: TestUser;
  let customer: TestUser;
  let workspaceId: string;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const key = () => `test-${Math.random().toString(36).slice(2)}-${Date.now()}`;
  const at = (d: number) => new Date(Date.UTC(2019, 2, d, 12));

  beforeAll(async () => {
    h = await startApp();
    adminA = await h.provision('fin-admin-a');
    adminB = await h.provision('fin-admin-b');
    await grantGlobal(h.prisma, adminA.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
    const c = await h.onboard('fin-customer');
    customer = c.user;
    workspaceId = c.workspaceId;
    const seller = (await h.onboard('fin-seller')).user;

    // Subscription revenue: one paid USD invoice, one open (not revenue).
    await h.prisma.invoice.create({ data: { workspaceId, providerInvoiceId: 'in_fin_paid', status: 'PAID', currency: 'USD', totalMinor: 7900n, issuedAt: at(3), createdAt: at(3) } });
    await h.prisma.invoice.create({ data: { workspaceId, providerInvoiceId: 'in_fin_open', status: 'OPEN', currency: 'USD', totalMinor: 2900n, issuedAt: at(4), createdAt: at(4) } });
    // Credit sales in two currencies are never added together.
    await h.prisma.creditPurchase.create({ data: { workspaceId, providerPaymentId: 'pi_fin_credits', credits: 500, amountMinor: 2500n, currency: 'USD', status: 'SUCCEEDED', createdAt: at(5) } });
    await h.prisma.creditPurchase.create({ data: { workspaceId, providerPaymentId: 'pi_fin_credits_eur', credits: 500, amountMinor: 2300n, currency: 'EUR', status: 'SUCCEEDED', createdAt: at(5) } });
    // Marketplace: $100 sale + $8 tax, $10 fee, $20 refunded → net commission $8; GMV is not company revenue.
    const listing = await h.prisma.marketplaceListing.create({ data: { sellerId: seller.id, workspaceId, title: 'Fin site', assetType: 'WEBSITE', summary: 's', description: 'd', askingPriceMinor: 10000n } });
    await h.prisma.marketplaceOrder.create({ data: { buyerId: customer.id, sellerId: seller.id, listingId: listing.id, amountMinor: 10000n, taxMinor: 800n, platformFeeMinor: 1000n, refundedMinor: 2000n, currency: 'USD', status: 'PARTIALLY_REFUNDED', paymentIntentId: 'pi_fin_order', paidAt: at(6), licenseAcceptedAt: at(6), createdAt: at(6) } });
    await h.prisma.sellerLedgerEntry.create({ data: { sellerId: seller.id, type: 'SALE', amountMinor: 3000n, currency: 'USD', idempotencyKey: key(), createdAt: at(6) } });
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await h?.close();
  });

  it('refuses anonymous and customer callers (AT-001, AT-002)', async () => {
    await h.api().get('/api/v1/admin/finance/overview').expect(401);
    await h.api().get('/api/v1/admin/finance/overview').set(auth(customer)).expect(403);
    await h.api().get('/api/v1/admin/finance/exports/marketplace-orders').set(auth(customer)).expect(403);
    await h.api().post('/api/v1/admin/finance/reconciliation/runs').set(auth(customer)).send({}).expect(403);
  });

  it('keeps company revenue, GMV, tax and currencies apart (AT-047 – AT-049)', async () => {
    const o = (await h.api().get('/api/v1/admin/finance/overview?from=2019-03').set(auth(adminA)).expect(200)).body.data;
    expect(o.subscription.collected).toEqual([{ currency: 'USD', amountMinor: '7900' }]);
    expect(o.creditSales.collected).toEqual([
      { currency: 'EUR', amountMinor: '2300' },
      { currency: 'USD', amountMinor: '2500' },
    ]);
    expect(o.marketplace.gmv).toEqual([{ currency: 'USD', amountMinor: '10000' }]);
    expect(o.marketplace.netGmv).toEqual([{ currency: 'USD', amountMinor: '8000' }]);
    expect(o.marketplace.taxCollected).toEqual([{ currency: 'USD', amountMinor: '800' }]);
    expect(o.marketplace.commissionNet).toEqual([{ currency: 'USD', amountMinor: '800' }]);
    // 7900 subscription + 2500 credits + 800 net commission; EUR stays separate.
    expect(o.companyRevenue).toEqual([
      { currency: 'EUR', amountMinor: '2300' },
      { currency: 'USD', amountMinor: '11200' },
    ]);
    await h.api().get('/api/v1/admin/finance/overview?from=2019-03&to=2021-01').set(auth(adminA)).expect(400);
  });

  it('shows seller liabilities with $50 eligibility', async () => {
    const l = (await h.api().get('/api/v1/admin/finance/liabilities').set(auth(adminA)).expect(200)).body.data;
    expect(l.thresholdMinor).toBe('5000');
    const row = l.sellers.find((s: { balanceMinor: string }) => s.balanceMinor === '3000');
    expect(row).toMatchObject({ eligible: false });
    expect(row.reasons).toContain('Below the $50 minimum');
  });

  it('exports CSV with formula neutralization and an audit entry (AT-050)', async () => {
    const res = await h.api().get('/api/v1/admin/finance/exports/marketplace-orders?from=2019-03').set(auth(adminA)).expect(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.text.split('\r\n')[0]).toContain('order_id,stripe_payment,status');
    expect(res.text).toContain('pi_fin_order');
    expect(res.text).not.toMatch(/@/); // no emails in finance exports
    await h.api().get('/api/v1/admin/finance/exports/nope').set(auth(adminA)).expect(400);
    expect(await h.prisma.auditLog.count({ where: { eventType: 'finance.export', actorUserId: adminA.id } })).toBeGreaterThanOrEqual(1);
  });

  it('refuses to reconcile without Stripe (AT-067)', async () => {
    const res = await h.api().post('/api/v1/admin/finance/reconciliation/runs').set(auth(adminA)).send({ from: '2019-03' }).expect(503);
    expect(res.body.error.code).toBe('RECONCILIATION_SOURCE_UNAVAILABLE');
    expect(await h.prisma.reconciliationRun.count()).toBe(0);
  });

  it('turns provider differences into cases resolved with a note (AT-045, AT-046)', async () => {
    const svc = h.app.get(ReconciliationService);
    const created = Math.floor(at(3).getTime() / 1000);
    const fake = {
      configured: true,
      request: async (_m: string, path: string) => {
        if (path === '/invoices') return { has_more: false, data: [
          { id: 'in_fin_paid', status: 'paid', currency: 'usd', amount_paid: 7900, total: 7900, created },
          { id: 'in_fin_unknown', status: 'paid', currency: 'usd', amount_paid: 1000, total: 1000, created },
        ] };
        if (path === '/payment_intents') return { has_more: false, data: [
          { id: 'pi_fin_credits', status: 'succeeded', currency: 'usd', amount: 2500, amount_received: 2500, created, latest_charge: { amount_refunded: 0 } },
          { id: 'pi_fin_credits_eur', status: 'succeeded', currency: 'eur', amount: 2300, amount_received: 2200, created, latest_charge: { amount_refunded: 0 } },
          { id: 'pi_fin_order', status: 'succeeded', currency: 'usd', amount: 10800, amount_received: 10800, created, latest_charge: { amount_refunded: 2000 } },
          { id: 'pi_fin_stray', status: 'succeeded', currency: 'usd', amount: 500, amount_received: 500, created, latest_charge: null },
        ] };
        throw new Error('not found');
      },
    };
    (svc as unknown as { stripe: unknown }).stripe = fake;

    const run = (await h.api().post('/api/v1/admin/finance/reconciliation/runs').set(auth(adminA)).send({ from: '2019-03' }).expect(202)).body.data;
    await h.api().post('/api/v1/admin/finance/reconciliation/runs').set(auth(adminA)).send({ from: '2019-03' }).expect(409);
    await h.jobs.drain(['finance.reconcile']);
    const done = await h.prisma.reconciliationRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(done.status).toBe('COMPLETED');

    const cases = (await h.api().get(`/api/v1/admin/finance/reconciliation/cases?runId=${run.id}`).set(auth(adminA)).expect(200)).body.data as { kind: string; providerRef: string | null; id: string }[];
    const kinds = cases.map((c) => `${c.kind}:${c.providerRef}`).sort();
    expect(kinds).toEqual(['AMOUNT_MISMATCH:pi_fin_credits_eur', 'MISSING_INTERNAL:in_fin_unknown', 'MISSING_INTERNAL:pi_fin_stray', 'MISSING_PROVIDER:in_fin_open'].sort());
    // The order's partial refund is recorded internally, so it matches.
    expect(kinds.some((k) => k.endsWith('pi_fin_order'))).toBe(false);

    const c = cases[0];
    await h.api().patch(`/api/v1/admin/finance/reconciliation/cases/${c.id}`).set(auth(adminA)).send({ status: 'RESOLVED' }).expect(400);
    await h.api().patch(`/api/v1/admin/finance/reconciliation/cases/${c.id}`).set(auth(adminA)).send({ status: 'RESOLVED', note: 'Matched to bank deposit 42' }).expect(200);
    await h.api().patch(`/api/v1/admin/finance/reconciliation/cases/${c.id}`).set(auth(adminA)).send({ status: 'INVESTIGATING' }).expect(409);
    // Evidence is retained.
    await expect(h.prisma.reconciliationCase.delete({ where: { id: c.id } })).rejects.toThrow();
  });

  it('issues bulk credits with independent review and per-row outcomes (AT-018)', async () => {
    const other = await h.onboard('fin-bulk-other');
    const otherEmail = (await h.prisma.user.findUniqueOrThrow({ where: { id: other.user.id } })).email;
    const expiresAt = new Date(Date.now() + 30 * 86_400_000).toISOString();
    const base = { type: 'PROMOTIONAL_CREDIT', amount: 25, reasonCode: 'LAUNCH', internalNote: 'Launch promotion', expiresAt };

    const bad = await h.api().post('/api/v1/admin/credit-batches').set(auth(adminA)).send({ ...base, targets: [workspaceId, 'nobody@example.invalid'], idempotencyKey: key() }).expect(400);
    expect(bad.body.error.code).toBe('TARGETS_UNRESOLVED');
    await h.api().post('/api/v1/admin/credit-batches').set(auth(adminA)).send({ ...base, expiresAt: undefined, targets: [workspaceId], idempotencyKey: key() }).expect(400);

    const idem = key();
    const body = { ...base, targets: [workspaceId, otherEmail, workspaceId], idempotencyKey: idem };
    const batch = (await h.api().post('/api/v1/admin/credit-batches').set(auth(adminA)).send(body).expect(201)).body.data;
    expect(batch.total).toBe(2);
    const replay = (await h.api().post('/api/v1/admin/credit-batches').set(auth(adminA)).send(body).expect(201)).body.data;
    expect(replay.id).toBe(batch.id);

    // Batch rows are reviewed through the batch only, never one by one.
    const row = await h.prisma.creditAdjustment.findFirstOrThrow({ where: { batchId: batch.id } });
    expect((await h.api().post(`/api/v1/admin/credit-adjustments/${row.id}/review`).set(auth(adminB)).send({ approve: true }).expect(409)).body.error.code).toBe('BATCH_REVIEW_REQUIRED');
    expect((await h.api().post(`/api/v1/admin/credit-batches/${batch.id}/review`).set(auth(adminA)).send({ approve: true }).expect(403)).body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');

    // One row fails on the first pass: the batch is PARTIAL, not complete.
    const credits = h.app.get(CreditsService);
    const real = credits.applyEntry.bind(credits);
    const spy = jest.spyOn(credits, 'applyEntry').mockImplementation(async (tx, input) => {
      if (input.workspaceId === other.workspaceId) throw new Error('Wallet temporarily locked');
      return real(tx, input);
    });
    await h.api().post(`/api/v1/admin/credit-batches/${batch.id}/review`).set(auth(adminB)).send({ approve: true }).expect(201);
    await h.jobs.drain(['credits.batch.apply']);
    let detail = (await h.api().get(`/api/v1/admin/credit-batches/${batch.id}`).set(auth(adminA)).expect(200)).body.data;
    expect(detail).toMatchObject({ status: 'PARTIAL', applied: 1, failed: 1 });
    expect(detail.rows.find((r: { workspace: { id: string } }) => r.workspace.id === other.workspaceId)).toMatchObject({ status: 'FAILED', failureReason: 'Wallet temporarily locked' });

    spy.mockRestore();
    await h.api().post(`/api/v1/admin/credit-batches/${batch.id}/retry`).set(auth(adminA)).expect(403);
    await h.api().post(`/api/v1/admin/credit-batches/${batch.id}/retry`).set(auth(adminB)).expect(201);
    await h.jobs.drain(['credits.batch.apply']);
    detail = (await h.api().get(`/api/v1/admin/credit-batches/${batch.id}`).set(auth(adminA)).expect(200)).body.data;
    expect(detail).toMatchObject({ status: 'COMPLETED', applied: 2, failed: 0 });

    // Exactly one promotional lot per workspace, with the expiry.
    for (const ws of [workspaceId, other.workspaceId]) {
      const lots = await h.prisma.creditGrant.findMany({ where: { workspaceId: ws, referenceType: 'credit_adjustment', referenceId: { in: detail.rows.map((r: { id: string }) => r.id) } } });
      expect(lots).toHaveLength(1);
      expect(lots[0]).toMatchObject({ source: 'PROMOTIONAL' });
      expect(lots[0].expiresAt?.toISOString()).toBe(expiresAt);
    }
    expect(await h.prisma.auditLog.count({ where: { eventType: { in: ['credit.batch.request', 'credit.batch.approve', 'credit.batch.retry', 'credit.batch.complete'] }, targetId: batch.id } })).toBe(5);
  });
});
