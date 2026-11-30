import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { CommissionService } from '../../src/marketplace/commission.service';

/**
 * Commission policy (Business Rules §3): versioned rules with precedence
 * seller agreement → product → category → global, two-person activation and
 * prospective changes. Acceptance AT-029 – AT-031 (rate resolution and exact
 * minor-unit split) and AT-030 (earlier versions stay resolvable for past times).
 */
describe('Commission policy', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let adminA: TestUser;
  let adminB: TestUser;
  let customer: TestUser;
  let sellerId: string;
  let listingId: string;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const soon = (ms = 0) => new Date(Date.now() + ms).toISOString();

  const propose = (body: Record<string, unknown>) => h.api().post('/api/v1/admin/marketplace/commission/rules').set(auth(adminA)).send({ note: 'Approved by finance committee', ...body });
  const approve = (id: string, by = adminB) => h.api().post(`/api/v1/admin/marketplace/commission/rules/${id}/decision`).set(auth(by)).send({ approve: true, note: 'Matches the signed policy' });

  beforeAll(async () => {
    h = await startApp();
    adminA = await h.provision('com-admin-a');
    adminB = await h.provision('com-admin-b');
    await grantGlobal(h.prisma, adminA.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
    customer = (await h.onboard('com-customer')).user;
    const seller = await h.onboard('com-seller');
    sellerId = seller.user.id;
    await h.prisma.sellerProfile.create({ data: { userId: sellerId, displayName: 'Commission Seller' } });
    listingId = (await h.prisma.marketplaceListing.create({ data: { sellerId, workspaceId: seller.workspaceId, title: 'Theme pack', assetType: 'WEBSITE', summary: 's', description: 'd', askingPriceMinor: 9999n, category: 'Templates & Themes' } })).id;
  });
  afterAll(async () => {
    // The test database is shared by all specs: retire these rules so other specs price orders from Marketplace Settings.
    await h?.prisma.commissionRule.updateMany({ where: { status: { in: ['ACTIVE', 'PENDING_APPROVAL'] } }, data: { status: 'RETIRED' } });
    await h?.close();
  });

  it('is closed to customers', async () => {
    await h.api().get('/api/v1/admin/marketplace/commission/rules').set(auth(customer)).expect(403);
    await h.api().post('/api/v1/admin/marketplace/commission/rules').set(auth(customer)).send({ scope: 'GLOBAL', rateBps: 100, note: 'nope nope' }).expect(403);
  });

  it('activates rates only after an independent approval and resolves by precedence', async () => {
    const svc = h.app.get(CommissionService);
    const ref = { id: listingId, sellerId, category: 'Templates & Themes' };
    const before = await svc.resolve(ref);
    expect(before.source).toBe('MARKETPLACE_SETTINGS');

    await propose({ scope: 'GLOBAL', rateBps: 1000, effectiveFrom: new Date(Date.now() - 3_600_000).toISOString() }).expect(400);
    const global = (await propose({ scope: 'GLOBAL', rateBps: 1000 }).expect(201)).body.data;
    expect(global.status).toBe('PENDING_APPROVAL');
    expect((await svc.resolve(ref)).source).toBe('MARKETPLACE_SETTINGS'); // pending rules never apply
    expect((await approve(global.id, adminA).expect(403)).body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');
    await approve(global.id).expect(201);
    await approve(global.id).expect(409);
    expect(await svc.resolve(ref)).toMatchObject({ source: 'GLOBAL', rateBps: 1000, ruleId: global.id });

    await propose({ scope: 'CATEGORY', targetKey: 'Not a category', rateBps: 1500 }).expect(400);
    const cat = (await propose({ scope: 'CATEGORY', targetKey: 'templates & themes', rateBps: 1500 }).expect(201)).body.data;
    await approve(cat.id).expect(201);
    const calc = (await h.api().post('/api/v1/admin/marketplace/commission/calculate').set(auth(adminA)).send({ listingId, priceMinor: 9999 }).expect(201)).body.data;
    expect(calc).toMatchObject({ currency: 'USD', platformMinor: '1499', sellerMinor: '8500', rule: { source: 'CATEGORY', rateBps: 1500 }, affiliate: { applied: false } });

    await propose({ scope: 'SELLER', targetKey: sellerId, rateBps: 500 }).expect(400); // needs the seller agreement
    const seller = (await propose({ scope: 'SELLER', targetKey: sellerId, rateBps: 500, agreementRef: 'AGR-2026-001' }).expect(201)).body.data;
    await approve(seller.id).expect(201);
    expect(await svc.resolve(ref)).toMatchObject({ source: 'SELLER', rateBps: 500 });

    const product = (await propose({ scope: 'PRODUCT', targetKey: listingId, rateBps: 2000 }).expect(201)).body.data;
    await approve(product.id).expect(201);
    // A documented seller agreement outranks a product override.
    expect(await svc.resolve(ref)).toMatchObject({ source: 'SELLER', rateBps: 500 });
    expect(await svc.resolve({ ...ref, sellerId: customer.id })).toMatchObject({ source: 'PRODUCT', rateBps: 2000 });
  });

  it('applies new versions prospectively and keeps the old one for past orders (AT-030)', async () => {
    const svc = h.app.get(CommissionService);
    const ref = { id: '00000000-0000-0000-0000-000000000001', sellerId: customer.id, category: null };
    const v1 = await svc.resolve(ref);
    expect(v1).toMatchObject({ source: 'GLOBAL', rateBps: 1000 });
    const start = soon(2_000);
    const v2 = (await propose({ scope: 'GLOBAL', rateBps: 1200, effectiveFrom: start }).expect(201)).body.data;
    expect(v2.version).toBe(2);
    await approve(v2.id).expect(201);
    const old = await h.prisma.commissionRule.findUniqueOrThrow({ where: { id: v1.ruleId! } });
    expect(old.status).toBe('ACTIVE');
    expect(old.effectiveTo?.toISOString()).toBe(new Date(start).toISOString());
    expect(await svc.resolve(ref, new Date())).toMatchObject({ rateBps: 1000, version: 1 });
    expect(await svc.resolve(ref, new Date(Date.parse(start) + 1000))).toMatchObject({ rateBps: 1200, version: 2 });
    // Rule versions are evidence.
    await expect(h.prisma.commissionRule.delete({ where: { id: old.id } })).rejects.toThrow();
    expect(await h.prisma.auditLog.count({ where: { eventType: { in: ['commission.rule.request', 'commission.rule.approve'] }, targetId: v2.id } })).toBe(2);
  });
});
