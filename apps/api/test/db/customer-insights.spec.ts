import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';

/**
 * Customer views (Super Admin V12): buyers, data requests, billing and
 * marketplace disputes, complaints. Staff only; money per currency.
 */
describe('Customer insights', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let admin: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });

  beforeAll(async () => {
    h = await startApp();
    admin = await h.provision('ci-admin');
    await grantGlobal(h.prisma, admin.id, 'SUPER_ADMIN');
  });
  afterAll(async () => {
    await h?.close();
  });

  it('aggregates buyers per currency and filters disputes and complaints', async () => {
    const buyer = await h.onboard('ci-buyer');
    const seller = await h.onboard('ci-seller');
    const listing = await h.prisma.marketplaceListing.create({ data: { sellerId: seller.user.id, workspaceId: seller.workspaceId, title: 'Insight site', assetType: 'WEBSITE', summary: 's', description: 'd', askingPriceMinor: 5000n } });
    const base = { buyerId: buyer.user.id, sellerId: seller.user.id, listingId: listing.id, licenseAcceptedAt: new Date() };
    const usd = await h.prisma.marketplaceOrder.create({ data: { ...base, amountMinor: 5000n, currency: 'USD', status: 'PAID', paidAt: new Date() } });
    await h.prisma.marketplaceOrder.create({ data: { ...base, amountMinor: 4000n, refundedMinor: 1000n, currency: 'EUR', status: 'PARTIALLY_REFUNDED', paidAt: new Date() } });
    await h.prisma.marketplaceOrder.create({ data: { ...base, amountMinor: 7000n, currency: 'USD', status: 'PENDING_PAYMENT' } });
    await h.prisma.marketplaceCase.create({ data: { kind: 'DISPUTE', orderId: usd.id, buyerId: buyer.user.id, sellerId: seller.user.id, reason: 'fraudulent', details: 'Stripe dispute dp_test', status: 'UNDER_REVIEW', requestedAmountMinor: 5000n } });
    await h.prisma.marketplaceCase.create({ data: { kind: 'ISSUE', orderId: usd.id, buyerId: buyer.user.id, sellerId: seller.user.id, reason: 'broken', details: 'Files missing' } });

    await h.api().get('/api/v1/admin/customer-insights/buyers').set(auth(buyer.user)).expect(403);
    const buyers = (await h.api().get('/api/v1/admin/customer-insights/buyers').query({ q: (await h.prisma.user.findUniqueOrThrow({ where: { id: buyer.user.id } })).email }).set(auth(admin)).expect(200)).body.data;
    const row = buyers.find((b: { user: { id: string } }) => b.user.id === buyer.user.id);
    expect(row).toMatchObject({ orders: 3, paidOrders: 2, openCases: 2 });
    expect(row.spend).toEqual(expect.arrayContaining([{ currency: 'USD', amountMinor: '5000' }, { currency: 'EUR', amountMinor: '4000' }]));
    expect(row.spend).toHaveLength(2);
    expect(row.refunded).toEqual([{ currency: 'EUR', amountMinor: '1000' }]);

    const disputes = (await h.api().get('/api/v1/admin/marketplace/cases').query({ kind: 'DISPUTE' }).set(auth(admin)).expect(200)).body.data;
    expect(disputes.length).toBeGreaterThan(0);
    expect(disputes.every((c: { kind: string }) => c.kind === 'DISPUTE')).toBe(true);
    const billing = (await h.api().get('/api/v1/admin/customer-insights/billing-disputes').set(auth(admin)).expect(200)).body.data;
    expect(billing.openMarketplaceDisputes).toBeGreaterThan(0);

    await h.api().post('/api/v1/user/support-tickets').set(auth(buyer.user)).send({ workspaceId: buyer.workspaceId, subject: 'Unhappy with an order', category: 'COMPLAINT', message: 'The seller never answered.' }).expect(201);
    const complaints = (await h.api().get('/api/v1/admin/support-tickets').query({ category: 'COMPLAINT' }).set(auth(admin)).expect(200)).body.data;
    expect(complaints.length).toBeGreaterThan(0);
    expect(complaints.every((t: { category: string }) => t.category === 'COMPLAINT')).toBe(true);
  });

  it('lists data export requests and privacy enquiries for staff only', async () => {
    const customer = await h.onboard('ci-export');
    await h.prisma.dataExportRequest.create({ data: { workspaceId: customer.workspaceId, requestedBy: customer.user.id, status: 'SUCCEEDED', sizeBytes: 2048n, completedAt: new Date() } });
    await h.api().get('/api/v1/admin/customer-insights/data-requests').set(auth(customer.user)).expect(403);
    const d = (await h.api().get('/api/v1/admin/customer-insights/data-requests').set(auth(admin)).expect(200)).body.data;
    expect(d.exports.find((e: { workspace: { id: string } }) => e.workspace.id === customer.workspaceId)).toMatchObject({ status: 'SUCCEEDED', sizeBytes: 2048 });
    expect(Array.isArray(d.privacy)).toBe(true);
  });
});
