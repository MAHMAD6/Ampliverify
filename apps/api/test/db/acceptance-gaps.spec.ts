import { BillingService } from '../../src/billing/billing.service';
import { CreditsService } from '../../src/commerce/credits.service';
import { RbacService } from '../../src/rbac/rbac.service';
import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';

/**
 * Acceptance checks that had no dedicated test: user search (AT-007), price
 * versions (AT-012), failed invoices and dunning (AT-016), concurrent credit
 * use (AT-019), period grants (AT-021), promotional expiry (AT-022),
 * out-of-order Stripe events (AT-032) and payout retries (AT-063).
 */
describe('Acceptance gaps', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let admin: TestUser;
  let adminB: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const realFetch = global.fetch;
  const stripePrices = new Map<string, Record<string, unknown>>();
  const stripeSubs = new Map<string, Record<string, unknown>>();
  const transferKeys: string[] = [];
  const transfersByKey = new Map<string, Record<string, unknown>>();
  let failNextTransfer = false;

  beforeAll(async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.startsWith('https://api.stripe.com')) return realFetch(input, init);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      const price = url.match(/\/v1\/prices\/([^?]+)/);
      if (price) return stripePrices.has(price[1]) ? json(200, stripePrices.get(price[1])) : json(404, { error: { message: 'No such price' } });
      const sub = url.match(/\/v1\/subscriptions\/([^?]+)/);
      if (sub) return stripeSubs.has(sub[1]) ? json(200, stripeSubs.get(sub[1])) : json(404, { error: { message: 'No such subscription' } });
      if (url.endsWith('/v1/transfers') && init?.method === 'POST') {
        const key = String((init.headers as Record<string, string>)['idempotency-key'] ?? '');
        transferKeys.push(key);
        if (failNextTransfer) {
          failNextTransfer = false;
          return json(500, { error: { message: 'Temporary provider error' } });
        }
        // Stripe returns the original result for a repeated idempotency key.
        if (!transfersByKey.has(key)) {
          const form = new URLSearchParams(String(init.body));
          transfersByKey.set(key, { id: `tr_gap_${transfersByKey.size + 1}`, object: 'transfer', amount: Number(form.get('amount')), amount_reversed: 0, currency: form.get('currency') });
        }
        return json(200, transfersByKey.get(key));
      }
      return json(404, { error: { message: 'unexpected Stripe call in test' } });
    });
    h = await startApp({ STRIPE_SECRET_KEY: 'sk_test_dummy' });
    admin = await h.provision('gap-admin');
    adminB = await h.provision('gap-admin-b');
    await grantGlobal(h.prisma, admin.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await h?.close();
  });

  it('searches users on the server by exact ID or email, with paging (AT-007)', async () => {
    const a = await h.provision('gap-search-a');
    const b = await h.provision('gap-search-b');
    const emailA = (await h.prisma.user.findUniqueOrThrow({ where: { id: a.id } })).email;
    await h.api().get('/api/v1/admin/users').query({ q: emailA }).set(auth(b)).expect(403);
    const byEmail = (await h.api().get('/api/v1/admin/users').query({ q: emailA.toUpperCase() }).set(auth(admin)).expect(200)).body.data;
    expect(byEmail.map((u: { id: string }) => u.id)).toEqual([a.id]);
    const byId = (await h.api().get('/api/v1/admin/users').query({ q: b.id }).set(auth(admin)).expect(200)).body.data;
    expect(byId.map((u: { id: string }) => u.id)).toEqual([b.id]);
    const page1 = (await h.api().get('/api/v1/admin/users').query({ limit: 1, offset: 0 }).set(auth(admin)).expect(200)).body.data;
    const page2 = (await h.api().get('/api/v1/admin/users').query({ limit: 1, offset: 1 }).set(auth(admin)).expect(200)).body.data;
    expect(page1).toHaveLength(1);
    expect(page2).toHaveLength(1);
    expect(page1[0].id).not.toBe(page2[0].id);
    const stats = (await h.api().get('/api/v1/admin/users/stats').set(auth(admin)).expect(200)).body.data;
    expect(stats.total).toBeGreaterThanOrEqual(4);
  });

  it('adds a new price version and keeps the old one unchanged (AT-012)', async () => {
    const code = `gap-plan-${Date.now()}`;
    stripePrices.set('price_gapv1', { id: 'price_gapv1', active: true, currency: 'usd', unit_amount: 2900, recurring: { interval: 'month', interval_count: 1 } });
    stripePrices.set('price_gapv2', { id: 'price_gapv2', active: true, currency: 'usd', unit_amount: 3900, recurring: { interval: 'month', interval_count: 1 } });
    await h.api().post('/api/v1/admin/plans').set(auth(admin)).send({ code, name: 'Gap plan', status: 'DRAFT' }).expect(201);
    const v1 = (await h.api().post(`/api/v1/admin/plans/${code}/prices`).set(auth(admin)).send({ billingInterval: 'MONTHLY', currency: 'USD', amountMinor: 2900, stripePriceId: 'price_gapv1' }).expect(201)).body.data;
    const v2 = (await h.api().post(`/api/v1/admin/plans/${code}/prices`).set(auth(admin)).send({ billingInterval: 'MONTHLY', currency: 'USD', amountMinor: 3900, stripePriceId: 'price_gapv2' }).expect(201)).body.data;
    const old = await h.prisma.planPrice.findUniqueOrThrow({ where: { id: v1.id } });
    expect(old).toMatchObject({ active: false, amountMinor: 2900n, providerPriceId: 'price_gapv1' });
    expect(await h.prisma.planPrice.findUniqueOrThrow({ where: { id: v2.id } })).toMatchObject({ active: true, amountMinor: 3900n, providerPriceId: 'price_gapv2' });

    const relink = await h.api().put(`/api/v1/admin/plans/${code}/prices/${v1.id}/stripe-price`).set(auth(admin)).send({ stripePriceId: 'price_gapv2' }).expect(400);
    expect(['PRICE_IMMUTABLE', 'STRIPE_PRICE_IN_USE']).toContain(relink.body.error.code);
    await expect(h.prisma.planPrice.update({ where: { id: v1.id }, data: { amountMinor: 1000n } })).rejects.toThrow(/immutable/);
    await expect(h.prisma.planPrice.update({ where: { id: v1.id }, data: { active: true } })).rejects.toThrow(/reactivated/);
    await expect(h.prisma.planPrice.delete({ where: { id: v1.id } })).rejects.toThrow();
  });

  it('keeps failed invoices unpaid, starts dunning and ignores late or repeated events (AT-016, AT-021, AT-032)', async () => {
    const billing = h.app.get(BillingService);
    const { workspaceId } = await h.onboard('gap-billing');
    const plan = await h.prisma.plan.create({ data: { code: `gap-sub-${Date.now()}`, name: 'Gap subscription', status: 'ACTIVE' } });
    const feature = await h.prisma.feature.findUniqueOrThrow({ where: { key: 'credits.monthly_grant' } });
    await h.prisma.planEntitlement.create({ data: { planId: plan.id, featureId: feature.id, enabled: true, limitNumeric: 100 } });
    const cus = `cus_gap_${workspaceId.slice(0, 8)}`;
    const subId = `sub_gap_${workspaceId.slice(0, 8)}`;
    const invId = `in_gap_${workspaceId.slice(0, 8)}`;
    await h.prisma.billingCustomer.create({ data: { workspaceId, provider: 'stripe', providerCustomerId: cus } });
    const start = Math.floor(Date.now() / 1000) - 60;
    const end = start + 30 * 86_400;
    const stripeSub = (status: string, periodStart = start, periodEnd = end) => ({ id: subId, object: 'subscription', customer: cus, status, metadata: { workspaceId, planId: plan.id }, items: { data: [] }, current_period_start: periodStart, current_period_end: periodEnd });
    const event = (id: string, type: string, object: Record<string, unknown>) => ({ id, type, data: { object } }) as unknown as Parameters<BillingService['handleEvent']>[0];
    const invoice = (status: string) => ({ id: invId, object: 'invoice', customer: cus, subscription: subId, status, total: 2900, currency: 'usd', created: start, lines: { data: [] } });
    const planGrants = () => h.prisma.creditLedger.count({ where: { reason: 'PLAN_GRANT', referenceId: { not: null }, wallet: { workspaceId } } });

    stripeSubs.set(subId, stripeSub('active'));
    await billing.handleEvent(event('evt_gap_1', 'customer.subscription.created', stripeSub('active')));

    // AT-016: a failed payment never marks the invoice paid or grants period credits.
    stripeSubs.set(subId, stripeSub('past_due'));
    await billing.handleEvent(event('evt_gap_2', 'invoice.payment_failed', invoice('open')));
    expect((await h.prisma.invoice.findUniqueOrThrow({ where: { providerInvoiceId: invId } })).status).toBe('OPEN');
    expect(await planGrants()).toBe(0);
    await billing.handleEvent(event('evt_gap_3', 'customer.subscription.updated', stripeSub('past_due')));
    const pastDue = await h.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: subId } });
    expect(pastDue.status).toBe('PAST_DUE');
    expect(pastDue.pastDueSince).not.toBeNull();

    // Recovery: paid once, credits granted once for the period (AT-021).
    stripeSubs.set(subId, stripeSub('active'));
    await billing.handleEvent(event('evt_gap_4', 'invoice.paid', invoice('paid')));
    await billing.handleEvent(event('evt_gap_4b', 'invoice.paid', invoice('paid')));
    await h.app.get(CreditsService).grantDuePeriodCredits();
    expect((await h.prisma.invoice.findUniqueOrThrow({ where: { providerInvoiceId: invId } })).status).toBe('PAID');
    expect(await planGrants()).toBe(1);

    // AT-032: a stale failure and a stale subscription snapshot arrive late.
    await billing.handleEvent(event('evt_gap_5', 'invoice.payment_failed', invoice('open')));
    expect((await h.prisma.invoice.findUniqueOrThrow({ where: { providerInvoiceId: invId } })).status).toBe('PAID');
    await billing.handleEvent(event('evt_gap_6', 'customer.subscription.updated', stripeSub('past_due')));
    const current = await h.prisma.subscription.findUniqueOrThrow({ where: { providerSubscriptionId: subId } });
    expect(current.status).toBe('ACTIVE');
    expect(current.pastDueSince).toBeNull();

    // AT-021: the next period grants again, exactly once.
    stripeSubs.set(subId, stripeSub('active', end, end + 30 * 86_400));
    await billing.handleEvent(event('evt_gap_7', 'customer.subscription.updated', stripeSub('active', end, end + 30 * 86_400)));
    const credits = h.app.get(CreditsService);
    await credits.grantPeriodCredits(current.id);
    await credits.grantPeriodCredits(current.id);
    expect(await planGrants()).toBe(2);
  });

  it('never overspends under concurrent consumption (AT-019)', async () => {
    const credits = h.app.get(CreditsService);
    const { workspaceId } = await h.onboard('gap-concurrency');
    const before = Number(await credits.balance(workspaceId));
    await h.prisma.$transaction((tx) => credits.applyEntry(tx, { workspaceId, delta: 10, reason: 'PURCHASE', referenceType: 'test', idempotencyKey: `gap-buy:${workspaceId}` }));
    const runs = await Promise.allSettled([0, 1, 2, 3, 4].map((i) => credits.reserve({ workspaceId, featureKey: 'geo.check', amount: 3, referenceType: 'test', referenceId: workspaceId, idempotencyKey: `gap-res:${workspaceId}:${i}` })));
    const ok = runs.filter((r) => r.status === 'fulfilled').length;
    expect(ok).toBe(Math.floor((before + 10) / 3));
    expect(Number(await credits.balance(workspaceId))).toBe(before + 10 - ok * 3);
    expect(Number(await credits.balance(workspaceId))).toBeGreaterThanOrEqual(0);

    // The same request twice at once is debited once.
    await h.prisma.$transaction((tx) => credits.applyEntry(tx, { workspaceId, delta: 5, reason: 'PURCHASE', referenceType: 'test', idempotencyKey: `gap-buy2:${workspaceId}` }));
    const balance = Number(await credits.balance(workspaceId));
    await Promise.allSettled([0, 1].map(() => credits.reserve({ workspaceId, featureKey: 'geo.check', amount: 2, referenceType: 'test', referenceId: workspaceId, idempotencyKey: `gap-same:${workspaceId}` })));
    expect(Number(await credits.balance(workspaceId))).toBe(balance - 2);
    expect(await h.prisma.creditLedger.count({ where: { idempotencyKey: `reserve:gap-same:${workspaceId}` } })).toBe(1);
  });

  it('expires only the unused part of a promotional grant (AT-022)', async () => {
    const credits = h.app.get(CreditsService);
    const { workspaceId } = await h.onboard('gap-promo');
    const before = Number(await credits.balance(workspaceId));
    const soon = new Date(Date.now() + 60_000);
    await h.prisma.$transaction(async (tx) => {
      await credits.applyEntry(tx, { workspaceId, delta: 20, reason: 'PURCHASE', referenceType: 'test', idempotencyKey: `gap-p-buy:${workspaceId}` });
      await credits.applyEntry(tx, { workspaceId, delta: 30, reason: 'PROMOTIONAL', referenceType: 'test', idempotencyKey: `gap-p-promo:${workspaceId}`, grant: { source: 'PROMOTIONAL', expiresAt: soon } });
    });
    const r = await credits.reserve({ workspaceId, featureKey: 'geo.check', amount: 10, referenceType: 'test', referenceId: workspaceId, idempotencyKey: `gap-p-use:${workspaceId}` });
    await credits.settle(r.id);
    const later = new Date(Date.now() + 120_000);
    await credits.expireLots(later);
    await credits.expireLots(later);
    const after = Number(await credits.balance(workspaceId));
    const promoLeft = (await credits.lots(workspaceId)).filter((l) => l.source === 'PROMOTIONAL');
    expect(promoLeft).toHaveLength(0);
    // Purchased and earlier credits are untouched; at most the promotional amount left the balance.
    expect(after).toBeGreaterThanOrEqual(before + 20 - 10);
    expect(after).toBeLessThan(before + 50 - 10);
    expect(await h.prisma.creditLedger.count({ where: { reason: 'EXPIRATION', wallet: { workspaceId } } })).toBe(1);
  });

  it('refuses a suspended or deleted account even with a valid token (AT-003)', async () => {
    const u = await h.provision('gap-revoked');
    await grantGlobal(h.prisma, u.id, 'SUPER_ADMIN');
    await h.api().get('/api/v1/admin/users').query({ limit: 1 }).set(auth(u)).expect(200);
    await h.prisma.user.update({ where: { id: u.id }, data: { status: 'SUSPENDED' } });
    const refused = await h.api().get('/api/v1/admin/users').query({ limit: 1 }).set(auth(u));
    expect([401, 403]).toContain(refused.status);
    expect(JSON.stringify(refused.body)).not.toContain('"email"');
    await h.api().get('/api/v1/admin/users').set({ authorization: 'Bearer not-a-token' }).expect(401);
  });

  it('refuses and audits a sub-admin escalating beyond their permissions (AT-005)', async () => {
    const sub = await h.provision('gap-subadmin');
    const target = await h.provision('gap-sub-target');
    const role = await h.app.get(RbacService).createRole(admin.id, { key: `GAP_ACCESS_${Date.now()}`, name: 'Access only', permissionKeys: ['admin.access.manage'] });
    await h.prisma.roleAssignment.create({ data: { userId: sub.id, roleId: role.id, scopeType: 'GLOBAL', createdBy: admin.id } });
    // SUPER_ADMIN holds every permission, so granting it is beyond what the sub-admin holds.
    const superRole = await h.prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    await h.api().post('/api/v1/admin/access-assignments').set(auth(sub)).send({ userId: target.id, roleId: superRole.id, scopeType: 'GLOBAL' }).expect(403);
    expect(await h.prisma.roleAssignment.count({ where: { userId: target.id, revokedAt: null } })).toBe(0);
    expect(await h.prisma.auditLog.count({ where: { eventType: 'security.escalation_denied', actorUserId: sub.id } })).toBe(1);
  });

  it('grants a credit purchase once when Stripe repeats the event (AT-020)', async () => {
    const billing = h.app.get(BillingService);
    const { workspaceId } = await h.onboard('gap-purchase');
    const pi = `pi_gap_${workspaceId.slice(0, 8)}`;
    const session = { id: `cs_gap_${workspaceId.slice(0, 8)}`, object: 'checkout.session', payment_status: 'paid', payment_intent: pi, amount_total: 1900, currency: 'usd', metadata: { kind: 'credits', credits: '25', workspaceId } };
    const before = Number(await h.app.get(CreditsService).balance(workspaceId));
    for (const id of ['evt_gap_buy_1', 'evt_gap_buy_2']) await billing.handleEvent({ id, type: 'checkout.session.completed', data: { object: session } } as unknown as Parameters<BillingService['handleEvent']>[0]);
    expect(await h.prisma.creditPurchase.count({ where: { providerPaymentId: pi } })).toBe(1);
    expect(Number(await h.app.get(CreditsService).balance(workspaceId))).toBe(before + 25);
  });

  it('blocks a vendor payout at $49.99 and allows it at $50.00 (AT-035, AT-036)', async () => {
    const seller = (await h.onboard('gap-threshold')).user;
    await h.prisma.sellerProfile.create({ data: { userId: seller.id, displayName: 'Threshold seller', payoutsEnabled: true, stripeAccountId: `acct_${seller.id.slice(0, 8)}`, payoutStatus: 'APPROVED', status: 'ACTIVE' } });
    const seed = (amountMinor: bigint, n: number) => h.prisma.sellerLedgerEntry.create({ data: { sellerId: seller.id, type: 'ADJUSTMENT', amountMinor, currency: 'USD', idempotencyKey: `gap-th:${seller.id}:${n}`, memo: 'Seed', availableAt: new Date(Date.now() - 1000) } });
    await seed(4_999n, 1);
    await h.api().post('/api/v1/user/marketplace/finances/payouts').set(auth(seller)).expect(400);
    expect(await h.prisma.sellerPayout.count({ where: { sellerId: seller.id } })).toBe(0);
    await seed(1n, 2);
    const payout = (await h.api().post('/api/v1/user/marketplace/finances/payouts').set(auth(seller)).expect(201)).body.data;
    expect(payout.amountMinor).toBe(5_000);
  });

  it('retries a failed payout with the same idempotency key and one transfer (AT-063)', async () => {
    const seller = (await h.onboard('gap-seller')).user;
    await h.prisma.sellerProfile.create({ data: { userId: seller.id, displayName: 'Gap seller', payoutsEnabled: true, stripeAccountId: `acct_${seller.id.slice(0, 8)}`, payoutStatus: 'APPROVED', status: 'ACTIVE' } });
    await h.prisma.sellerLedgerEntry.create({ data: { sellerId: seller.id, type: 'ADJUSTMENT', amountMinor: 6_000n, currency: 'USD', idempotencyKey: `gap-seed:${seller.id}`, memo: 'Seed earnings', availableAt: new Date(Date.now() - 1000) } });
    const payout = (await h.api().post('/api/v1/user/marketplace/finances/payouts').set(auth(seller)).expect(201)).body.data;
    const act = (u: TestUser, action: string) => h.api().post(`/api/v1/admin/marketplace/payouts/${payout.id}/action`).set(auth(u)).send({ action });
    await act(admin, 'APPROVE').expect(201);

    const keysBefore = transferKeys.length;
    failNextTransfer = true;
    expect((await act(adminB, 'PROCESS').expect(400)).body.error.code).toBe('PAYOUT_FAILED');
    expect((await h.prisma.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } })).status).toBe('FAILED');
    await act(adminB, 'PROCESS').expect(201);
    await act(adminB, 'PROCESS').expect(400); // already submitted

    const keys = transferKeys.slice(keysBefore);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
    const done = await h.prisma.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(done.status).toBe('PROCESSING');
    expect(done.providerTransferId).toBe(transfersByKey.get(keys[0])!.id);
    expect(done.paidAt).toBeNull();
  });
});
