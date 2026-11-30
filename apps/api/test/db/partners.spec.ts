import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { PartnersService } from '../../src/partners/partners.service';

/**
 * Partnerships & Affiliates (WP4): approval with a recorded agreement, link
 * attribution, two-person program activation, referral earnings only on paid
 * invoices (AT-041), payouts refused for unsupported countries (AT-042), while
 * terms are unapproved and below the threshold (AT-043), and reversals as new
 * ledger entries.
 */
describe('Partners', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let adminA: TestUser;
  let adminB: TestUser;
  let partner: TestUser;
  let referred: { user: TestUser; workspaceId: string };
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const program = (body: Record<string, unknown>) =>
    h.api().post('/api/v1/admin/partners/programs').set(auth(adminA)).send({ kind: 'REFERRAL', name: 'Referral program', holdDays: 0, currency: 'USD', note: 'Approved by the partnerships committee', ...body });
  const decideProgram = (id: string, by: TestUser) => h.api().post(`/api/v1/admin/partners/programs/${id}/decision`).set(auth(by)).send({ approve: true, note: 'Matches the signed terms' });
  const paid = (invoiceId: string, basis: number) => h.app.get(PartnersService).handleStripeEvent({ id: `evt_${invoiceId}`, type: 'invoice.paid', data: { object: { id: invoiceId, total_excluding_tax: basis } } });

  beforeAll(async () => {
    h = await startApp();
    adminA = await h.provision('ptn-admin-a');
    adminB = await h.provision('ptn-admin-b');
    await grantGlobal(h.prisma, adminA.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
    partner = await h.provision('ptn-partner');
    referred = await h.onboard('ptn-referred');
  });
  afterAll(async () => {
    // Shared test database: leave no ACTIVE program behind for other specs.
    await h?.prisma.referralProgram.updateMany({ where: { status: { in: ['ACTIVE', 'PENDING_APPROVAL'] } }, data: { status: 'RETIRED' } });
    await h?.close();
  });

  it('approves partners only with a recorded agreement', async () => {
    const applied = (await h.api().post('/api/v1/user/partners/apply').set(auth(partner)).send({ kind: 'REFERRAL', displayName: 'Growth Partner', country: 'us' }).expect(201)).body.data;
    expect(applied).toMatchObject({ status: 'APPLIED', code: null, country: 'US' });
    await h.api().post('/api/v1/user/partners/apply').set(auth(partner)).send({ kind: 'REFERRAL', displayName: 'Again', country: 'US' }).expect(409);
    await h.api().get('/api/v1/admin/partners').set(auth(partner)).expect(403);

    const decide = (body: Record<string, unknown>) => h.api().post(`/api/v1/admin/partners/${applied.id}/decision`).set(auth(adminA)).send({ decision: 'APPROVE', note: 'Vetted partner', ...body });
    expect((await decide({}).expect(400)).body.error.code).toBe('AGREEMENT_REQUIRED');
    await decide({ agreementRef: 'PA-2026-014', agreementVersion: 'v1' }).expect(201);
    const me = (await h.api().get('/api/v1/user/partners/me').set(auth(partner)).expect(200)).body.data;
    expect(me.status).toBe('APPROVED');
    expect(me.code).toMatch(/^[A-Z2-9]{8}$/);
  });

  it('attributes new accounts once and never to the partner themself', async () => {
    const { code } = (await h.api().get('/api/v1/user/partners/me').set(auth(partner))).body.data;
    expect((await h.api().post('/api/v1/user/partners/attribution').set(auth(partner)).send({ code }).expect(201)).body.data.attributed).toBe(false);
    expect((await h.api().post('/api/v1/user/partners/attribution').set(auth(referred.user)).send({ code }).expect(201)).body.data.attributed).toBe(true);
    expect((await h.api().post('/api/v1/user/partners/attribution').set(auth(referred.user)).send({ code }).expect(201)).body.data.attributed).toBe(false);
    await expect(h.prisma.partnerReferral.deleteMany({ where: { referredUserId: referred.user.id } })).rejects.toThrow();
  });

  it('earns only under an independently approved program, once per paid invoice (AT-041)', async () => {
    await h.prisma.invoice.create({ data: { workspaceId: referred.workspaceId, providerInvoiceId: 'in_ptn_open', status: 'OPEN', currency: 'USD', totalMinor: 7900n, issuedAt: new Date() } });
    await h.prisma.invoice.create({ data: { workspaceId: referred.workspaceId, providerInvoiceId: 'in_ptn_paid', status: 'PAID', currency: 'USD', totalMinor: 9480n, issuedAt: new Date() } });
    expect(await paid('in_ptn_paid', 7900)).toBe(false); // no ACTIVE program yet

    const v1 = (await program({ rateBps: 2000, durationMonths: 12 }).expect(201)).body.data;
    expect(v1.status).toBe('PENDING_APPROVAL');
    expect((await decideProgram(v1.id, adminA).expect(403)).body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');
    await decideProgram(v1.id, adminB).expect(201);
    await decideProgram(v1.id, adminB).expect(409);

    expect(await paid('in_ptn_open', 7900)).toBe(false); // unpaid invoices earn nothing
    expect(await paid('in_ptn_paid', 7900)).toBe(true);
    await paid('in_ptn_paid', 7900); // webhook retry
    const earnings = await h.prisma.partnerLedgerEntry.findMany({ where: { sourceId: { in: (await h.prisma.invoice.findMany({ where: { workspaceId: referred.workspaceId } })).map((i) => i.id) } } });
    expect(earnings).toHaveLength(1);
    expect(earnings[0]).toMatchObject({ type: 'EARNING', amountMinor: 1580n, currency: 'USD', programId: v1.id }); // 20% of the amount excluding tax
  });

  it('keeps payouts closed until terms are approved, and below the threshold (AT-043)', async () => {
    expect((await h.api().post('/api/v1/user/partners/payouts').set(auth(partner)).expect(409)).body.error.code).toBe('PARTNER_PAYOUTS_NOT_APPROVED');
    const v2 = (await program({ rateBps: 2000, durationMonths: 12, payoutThresholdMinor: 5000 }).expect(201)).body.data;
    expect(v2.version).toBeGreaterThan(1);
    await decideProgram(v2.id, adminB).expect(201);
    const active = await h.prisma.referralProgram.findMany({ where: { kind: 'REFERRAL', status: 'ACTIVE' } });
    expect(active.map((p) => p.id)).toEqual([v2.id]);
    expect((await h.api().post('/api/v1/user/partners/payouts').set(auth(partner)).expect(400)).body.error.code).toBe('BELOW_THRESHOLD');
  });

  it('refuses payouts for unsupported countries (AT-042)', async () => {
    const abroad = await h.provision('ptn-abroad');
    const acc = (await h.api().post('/api/v1/user/partners/apply').set(auth(abroad)).send({ kind: 'REFERRAL', displayName: 'Abroad Partner', country: 'PK' }).expect(201)).body.data;
    await h.api().post(`/api/v1/admin/partners/${acc.id}/decision`).set(auth(adminB)).send({ decision: 'APPROVE', note: 'Vetted partner', agreementRef: 'PA-2026-015', agreementVersion: 'v1' }).expect(201);
    expect((await h.api().post('/api/v1/user/partners/payouts').set(auth(abroad)).expect(403)).body.error.code).toBe('PAYOUT_COUNTRY_UNSUPPORTED');
  });

  it('reverses earnings with a new entry and keeps the ledger append-only', async () => {
    const acc = await h.prisma.partnerAccount.findUniqueOrThrow({ where: { userId: partner.id } });
    const earning = await h.prisma.partnerLedgerEntry.findFirstOrThrow({ where: { partnerId: acc.id, type: 'EARNING' } });
    const reverse = () => h.api().post(`/api/v1/admin/partners/ledger/${earning.id}/reverse`).set(auth(adminA)).send({ reason: 'Customer refunded' });
    await reverse().expect(201);
    expect((await reverse().expect(409)).body.error.code).toBe('ALREADY_REVERSED');
    const sum = await h.prisma.partnerLedgerEntry.aggregate({ where: { partnerId: acc.id }, _sum: { amountMinor: true } });
    expect(sum._sum.amountMinor).toBe(0n);
    const ledger = (await h.api().get(`/api/v1/admin/partners/ledger?partnerId=${acc.id}`).set(auth(adminA)).expect(200)).body.data;
    expect(ledger.find((r: { id: string }) => r.id === earning.id).reversed).toBe(true);
    await expect(h.prisma.partnerLedgerEntry.delete({ where: { id: earning.id } })).rejects.toThrow();
    expect(await h.prisma.auditLog.count({ where: { eventType: 'partner.earning.reverse', targetId: earning.id } })).toBe(1);
  });
});
