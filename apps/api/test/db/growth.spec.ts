import { randomUUID } from 'crypto';
import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';

/**
 * Marketing & Growth: promo codes exist in Stripe only after a different
 * administrator approves them (idempotently), are deactivated rather than
 * deleted, and the acquisition funnel counts stored records.
 */
describe('Growth', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let adminA: TestUser;
  let adminB: TestUser;
  let customer: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const realFetch = global.fetch;
  const calls: { method: string; path: string; body: URLSearchParams; key: string | null }[] = [];
  const tag = randomUUID().slice(0, 6).toUpperCase();

  beforeAll(async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.startsWith('https://api.stripe.com')) return realFetch(input, init);
      const path = new URL(url).pathname.replace('/v1', '');
      const headers = new Headers(init?.headers);
      calls.push({ method: init?.method ?? 'GET', path, body: new URLSearchParams(String(init?.body ?? '')), key: headers.get('idempotency-key') });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
      if (path === '/coupons') return json({ id: 'coupon_1' });
      if (path === '/promotion_codes') return json({ id: 'promo_1' });
      if (path.startsWith('/promotion_codes/')) return json({ id: 'promo_1', times_redeemed: 4, active: init?.method === 'POST' ? false : true });
      return new Response(JSON.stringify({ error: { message: 'unexpected Stripe call in test' } }), { status: 404 });
    });
    h = await startApp({ STRIPE_SECRET_KEY: 'sk_test_dummy' });
    adminA = await h.provision('growth-admin-a');
    adminB = await h.provision('growth-admin-b');
    await grantGlobal(h.prisma, adminA.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
    customer = await h.provision('growth-customer');
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await h?.close();
  });

  it('creates a promo code in Stripe only after a second administrator approves it', async () => {
    await h.api().get('/api/v1/admin/growth/promos').set(auth(customer)).expect(403);
    const request = (body: Record<string, unknown>) => h.api().post('/api/v1/admin/growth/promos').set(auth(adminA)).send({ code: `launch${tag}`, name: 'Launch offer', duration: 'REPEATING', durationMonths: 3, note: 'Approved by marketing lead', ...body });
    expect((await request({ percentOffBps: 2000, amountOffMinor: 500, currency: 'USD' }).expect(400)).body.error.code).toBe('DISCOUNT_INVALID');
    expect((await request({ percentOffBps: 2000, durationMonths: null }).expect(400)).body.error.code).toBe('DURATION_INVALID');
    const promo = (await request({ percentOffBps: 2000, maxRedemptions: 100 }).expect(201)).body.data;
    expect(promo).toMatchObject({ code: `LAUNCH${tag}`, status: 'PENDING_APPROVAL', providerPromotionCodeId: null });
    expect((await request({ percentOffBps: 1000 }).expect(409)).body.error.code).toBe('CODE_TAKEN');
    expect(calls).toHaveLength(0);

    const decide = (by: TestUser) => h.api().post(`/api/v1/admin/growth/promos/${promo.id}/decision`).set(auth(by)).send({ approve: true, note: 'Within the approved budget' });
    expect((await decide(adminA).expect(403)).body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');
    expect(calls).toHaveLength(0);
    const active = (await decide(adminB).expect(201)).body.data;
    expect(active).toMatchObject({ status: 'ACTIVE', providerCouponId: 'coupon_1', providerPromotionCodeId: 'promo_1', reviewedBy: adminB.id });
    expect(calls.map((c) => [c.path, c.key])).toEqual([
      ['/coupons', `promo-coupon:${promo.id}`],
      ['/promotion_codes', `promo-code:${promo.id}`],
    ]);
    expect(calls[0].body.get('percent_off')).toBe('20');
    expect(calls[0].body.get('duration_in_months')).toBe('3');
    expect(calls[1].body.get('code')).toBe(`LAUNCH${tag}`);
    await decide(adminB).expect(409);

    await h.api().post('/api/v1/admin/growth/promos/sync').set(auth(adminA)).expect(201);
    expect((await h.prisma.promoOffer.findUniqueOrThrow({ where: { id: promo.id } })).timesRedeemed).toBe(4);

    await h.api().post(`/api/v1/admin/growth/promos/${promo.id}/deactivate`).set(auth(adminA)).send({ reason: 'Campaign ended' }).expect(201);
    expect((await h.prisma.promoOffer.findUniqueOrThrow({ where: { id: promo.id } })).status).toBe('DEACTIVATED');
    await expect(h.prisma.promoOffer.delete({ where: { id: promo.id } })).rejects.toThrow();
    expect(await h.prisma.auditLog.count({ where: { targetId: promo.id } })).toBe(3);
  });

  it('rejects without touching Stripe', async () => {
    calls.length = 0;
    const p = (await h.api().post('/api/v1/admin/growth/promos').set(auth(adminA)).send({ code: `fixed${tag}`, name: 'Fixed', amountOffMinor: 500, currency: 'usd', duration: 'ONCE', note: 'Trial offer for webinar' }).expect(201)).body.data;
    expect(p).toMatchObject({ amountOffMinor: '500', currency: 'USD' });
    await h.api().post(`/api/v1/admin/growth/promos/${p.id}/decision`).set(auth(adminB)).send({ approve: false, note: 'Not in budget' }).expect(201);
    expect((await h.prisma.promoOffer.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('REJECTED');
    expect(calls).toHaveLength(0);
  });

  it('reports the acquisition funnel by month', async () => {
    const f = (await h.api().get('/api/v1/admin/growth/funnel?months=3').set(auth(adminA)).expect(200)).body.data;
    expect(f.months).toHaveLength(3);
    expect(f.months[2].month).toBe(new Date().toISOString().slice(0, 7));
    expect(f.months[2].signups).toBeGreaterThanOrEqual(3); // the users created by this spec
    await h.api().get('/api/v1/admin/growth/overview').set(auth(customer)).expect(403);
    expect((await h.api().get('/api/v1/admin/growth/overview').set(auth(adminA)).expect(200)).body.data.stripeConfigured).toBe(true);
  });
});
