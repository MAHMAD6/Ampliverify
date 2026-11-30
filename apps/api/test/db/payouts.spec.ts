import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { CommerceService } from '../../src/marketplace/commerce.service';

/**
 * Vendor payouts (Business Rules §4; WP4 exit gate): atomic reservation under
 * concurrent requests (AT-037), independent approval (AT-038) and PAID only
 * after Stripe confirms the transfer (AT-039, AT-040).
 */
describe('Vendor payouts', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let adminA: TestUser;
  let adminB: TestUser;
  let seller: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const realFetch = global.fetch;
  const transfers = new Map<string, Record<string, unknown>>();
  let reverseNext = false;

  const makeSeller = async (u: TestUser, amountMinor: bigint) => {
    await h.prisma.sellerProfile.create({ data: { userId: u.id, displayName: `Seller ${u.id.slice(0, 6)}`, payoutsEnabled: true, stripeAccountId: `acct_${u.id.slice(0, 8)}`, payoutStatus: 'APPROVED', status: 'ACTIVE' } });
    await h.prisma.sellerLedgerEntry.create({ data: { sellerId: u.id, type: 'ADJUSTMENT', amountMinor, currency: 'USD', idempotencyKey: `seed:${u.id}`, memo: 'Seed earnings', availableAt: new Date(Date.now() - 1000) } });
  };

  beforeAll(async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (!url.startsWith('https://api.stripe.com')) return realFetch(input, init);
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
      if (url.endsWith('/v1/transfers') && init?.method === 'POST') {
        const form = new URLSearchParams(String(init.body));
        const t = { id: `tr_${transfers.size + 1}`, object: 'transfer', amount: Number(form.get('amount')), amount_reversed: reverseNext ? Number(form.get('amount')) : 0, currency: form.get('currency'), metadata: { payoutId: form.get('metadata[payoutId]') } };
        transfers.set(t.id, t);
        return json(200, t);
      }
      const m = url.match(/\/v1\/transfers\/([^?]+)/);
      if (m) return transfers.has(m[1]) ? json(200, transfers.get(m[1])) : json(404, { error: { message: 'No such transfer' } });
      return json(404, { error: { message: 'unexpected Stripe call in test' } });
    });
    h = await startApp({ STRIPE_SECRET_KEY: 'sk_test_dummy' });
    adminA = await h.provision('pay-admin-a');
    adminB = await h.provision('pay-admin-b');
    await grantGlobal(h.prisma, adminA.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
    seller = (await h.onboard('pay-seller')).user;
    await makeSeller(seller, 7_500n);
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await h?.close();
  });

  it('reserves the balance once under concurrent requests (AT-037)', async () => {
    const results = await Promise.all([0, 1, 2].map(() => h.api().post('/api/v1/user/marketplace/finances/payouts').set(auth(seller))));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    const payouts = await h.prisma.sellerPayout.findMany({ where: { sellerId: seller.id } });
    expect(payouts).toHaveLength(1);
    expect(payouts[0].amountMinor).toBe(7_500n);
    const sum = await h.prisma.sellerLedgerEntry.aggregate({ where: { sellerId: seller.id }, _sum: { amountMinor: true } });
    expect(sum._sum.amountMinor).toBe(0n);
  });

  it('marks a payout paid only after Stripe confirms the transfer (AT-038, AT-039)', async () => {
    const payout = await h.prisma.sellerPayout.findFirstOrThrow({ where: { sellerId: seller.id } });
    const act = (u: TestUser, action: string) => h.api().post(`/api/v1/admin/marketplace/payouts/${payout.id}/action`).set(auth(u)).send({ action });
    await act(adminA, 'APPROVE').expect(201);
    await act(adminA, 'APPROVE').expect(400);
    expect((await act(adminA, 'PROCESS').expect(403)).body.error.code).toBe('DUAL_CONTROL');
    await act(adminB, 'PROCESS').expect(201);
    const submitted = await h.prisma.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(submitted.status).toBe('PROCESSING');
    expect(submitted.providerTransferId).toBe('tr_1');
    expect(submitted.paidAt).toBeNull();

    await h.app.get(CommerceService).confirmSubmittedPayouts();
    const paid = await h.prisma.sellerPayout.findUniqueOrThrow({ where: { id: payout.id } });
    expect(paid.status).toBe('PAID');
    expect(paid.paidAt).not.toBeNull();
    // Re-running confirmation changes nothing.
    await h.app.get(CommerceService).confirmSubmittedPayouts();
    expect(await h.prisma.auditLog.count({ where: { eventType: 'marketplace.payout.paid', targetId: payout.id } })).toBe(1);
  });

  it('refuses self-approval and keeps reversed transfers unpaid (AT-038, AT-040)', async () => {
    await makeSeller(adminA, 6_000n);
    const own = (await h.api().post('/api/v1/user/marketplace/finances/payouts').set(auth(adminA)).expect(201)).body.data;
    expect((await h.api().post(`/api/v1/admin/marketplace/payouts/${own.id}/action`).set(auth(adminA)).send({ action: 'APPROVE' }).expect(403)).body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');
    await h.api().post(`/api/v1/admin/marketplace/payouts/${own.id}/action`).set(auth(adminB)).send({ action: 'APPROVE' }).expect(201);
    reverseNext = true;
    // adminB approved, so a different admin (not the seller) must process: create a third admin.
    const adminC = await h.provision('pay-admin-c');
    await grantGlobal(h.prisma, adminC.id, 'SUPER_ADMIN');
    await h.api().post(`/api/v1/admin/marketplace/payouts/${own.id}/action`).set(auth(adminC)).send({ action: 'PROCESS' }).expect(201);
    await h.app.get(CommerceService).confirmSubmittedPayouts();
    const failed = await h.prisma.sellerPayout.findUniqueOrThrow({ where: { id: own.id } });
    expect(failed.status).toBe('FAILED');
    expect(failed.paidAt).toBeNull();
    // The amount stays reserved until an administrator retries or cancels.
    const sum = await h.prisma.sellerLedgerEntry.aggregate({ where: { sellerId: adminA.id }, _sum: { amountMinor: true } });
    expect(sum._sum.amountMinor).toBe(0n);
  });
});
