import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { ModerationService } from '../../src/governance/moderation.service';

/**
 * V2 Super Admin governance (Super Admin V12 package): scoped moderation,
 * appeals, step-up, Super Admin grants, Customer 360 and the approval inbox.
 * Acceptance AT-001, AT-002, AT-004, AT-006, AT-008 – AT-011.
 */
describe('Super Admin governance', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let adminA: TestUser;
  let adminB: TestUser;
  let customer: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const key = () => `test-${Math.random().toString(36).slice(2)}-${Date.now()}`;

  beforeAll(async () => {
    h = await startApp();
    adminA = await h.provision('gov-admin-a');
    adminB = await h.provision('gov-admin-b');
    await grantGlobal(h.prisma, adminA.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
    customer = (await h.onboard('gov-customer', { domain: 'gov-customer.example.test' })).user;
  });
  afterAll(async () => {
    delete process.env.ADMIN_STEP_UP;
    await h?.close();
  });

  it('refuses anonymous and customer callers on admin governance routes (AT-001, AT-002)', async () => {
    await h.api().get('/api/v1/admin/approvals').expect(401);
    await h.api().get('/api/v1/admin/approvals').set(auth(customer)).expect(403);
    await h.api().get(`/api/v1/admin/customers/${customer.id}/360`).set(auth(customer)).expect(403);
    await h.api().post(`/api/v1/admin/users/${adminA.id}/moderation-actions`).set(auth(customer)).send({ scope: 'SYSTEM', action: 'WARN', reason: 'nope nope', idempotencyKey: key() }).expect(403);
  });

  it('marketplace suspension blocks marketplace writes but keeps SEO tools (AT-009)', async () => {
    // Without a restriction the listing endpoint validates the body (400).
    await h.api().post('/api/v1/user/marketplace/listings').set(auth(customer)).send({}).expect(400);
    await h.api().post(`/api/v1/admin/users/${customer.id}/moderation-actions`).set(auth(adminA)).send({ scope: 'MARKETPLACE', action: 'SUSPEND', reason: 'Repeated policy violations', idempotencyKey: key() }).expect(400); // needs an end time
    const idem = key();
    const body = { scope: 'MARKETPLACE', action: 'SUSPEND', reason: 'Repeated policy violations', severity: 'HIGH', caseId: 'MOD-1', expiresAt: new Date(Date.now() + 86_400_000).toISOString(), idempotencyKey: idem };
    const first = (await h.api().post(`/api/v1/admin/users/${customer.id}/moderation-actions`).set(auth(adminA)).send(body).expect(201)).body.data;
    expect(first.revokeSessionsFor).toBeNull();
    const replay = (await h.api().post(`/api/v1/admin/users/${customer.id}/moderation-actions`).set(auth(adminA)).send(body).expect(201)).body.data;
    expect(replay).toMatchObject({ replayed: true, restriction: { id: first.restriction.id } });

    const blocked = await h.api().post('/api/v1/user/marketplace/listings').set(auth(customer)).send({}).expect(403);
    expect(blocked.body.error.code).toBe('MARKETPLACE_RESTRICTED');
    await h.api().get('/api/v1/user/projects').set(auth(customer)).expect(200);
    await h.api().get('/api/v1/public/marketplace/listings').expect(200);

    const mine = (await h.api().get('/api/v1/user/account/restrictions').set(auth(customer)).expect(200)).body.data;
    expect(mine).toMatchObject({ systemRestricted: false, marketplaceRestricted: true });
    expect(await h.prisma.auditLog.count({ where: { eventType: 'moderation.marketplace.suspend', targetId: customer.id } })).toBe(1);
    expect(await h.prisma.notification.count({ where: { userId: customer.id, eventKey: 'account.restriction' } })).toBeGreaterThanOrEqual(1);

    await h.api().post(`/api/v1/admin/moderation/restrictions/${first.restriction.id}/lift`).set(auth(adminB)).send({ reason: 'Reviewed and restored' }).expect(200);
    await h.api().post('/api/v1/user/marketplace/listings').set(auth(customer)).send({}).expect(400);
  });

  it('system ban blocks the account, keeps the appeal route and needs an independent reviewer (AT-010, AT-011)', async () => {
    const banned = (await h.onboard('gov-banned')).user;
    const res = (await h.api().post(`/api/v1/admin/users/${banned.id}/moderation-actions`).set(auth(adminA)).send({ scope: 'SYSTEM', action: 'BAN', reason: 'Fraudulent chargebacks', idempotencyKey: key() }).expect(201)).body.data;
    expect(res.revokeSessionsFor).toBe(banned.authSubject);

    const denied = await h.api().get('/api/v1/user/organizations').set(auth(banned)).expect(403);
    expect(denied.body.error.code).toBe('ACCOUNT_RESTRICTED');
    await h.api().get('/api/v1/user/account/restrictions').set(auth(banned)).expect(200);
    await h.api().post('/api/v1/user/account/appeals').set(auth(banned)).send({ restrictionId: res.restriction.id, message: 'short' }).expect(400);
    const appeal = (await h.api().post('/api/v1/user/account/appeals').set(auth(banned)).send({ restrictionId: res.restriction.id, message: 'The chargebacks were my bank error and have been withdrawn.' }).expect(201)).body.data;
    await h.api().post('/api/v1/user/account/appeals').set(auth(banned)).send({ restrictionId: res.restriction.id, message: 'Second appeal while the first is still open.' }).expect(409);

    const inbox = (await h.api().get('/api/v1/admin/approvals').set(auth(adminB)).expect(200)).body.data;
    expect(inbox.items.some((i: { id: string }) => i.id === appeal.id)).toBe(true);

    const own = await h.api().post(`/api/v1/admin/moderation/appeals/${appeal.id}/decision`).set(auth(adminA)).send({ decision: 'OVERTURNED', note: 'my own call' }).expect(403);
    expect(own.body.error.code).toBe('INDEPENDENT_REVIEW_REQUIRED');
    await h.api().post(`/api/v1/admin/moderation/appeals/${appeal.id}/decision`).set(auth(adminB)).send({ decision: 'OVERTURNED', note: 'Bank confirmed the error' }).expect(200);
    await h.api().post(`/api/v1/admin/moderation/appeals/${appeal.id}/decision`).set(auth(adminB)).send({ decision: 'UPHELD', note: 'second decision' }).expect(409);

    await h.api().get('/api/v1/user/organizations').set(auth(banned)).expect(200);
    const row = await h.prisma.userRestriction.findUniqueOrThrow({ where: { id: res.restriction.id } });
    expect(row.state).toBe('LIFTED');
    // Evidence is retained: rows cannot be deleted.
    await expect(h.prisma.userRestriction.delete({ where: { id: row.id } })).rejects.toThrow();
  });

  it('protects self, Super Admins and stacks; expires suspensions', async () => {
    await h.api().post(`/api/v1/admin/users/${adminA.id}/moderation-actions`).set(auth(adminA)).send({ scope: 'SYSTEM', action: 'WARN', reason: 'self check', idempotencyKey: key() }).expect(403);
    const prot = await h.api().post(`/api/v1/admin/users/${adminB.id}/moderation-actions`).set(auth(adminA)).send({ scope: 'SYSTEM', action: 'WARN', reason: 'peer check', idempotencyKey: key() }).expect(403);
    expect(prot.body.error.code).toBe('PROTECTED_ACCOUNT');

    const target = (await h.onboard('gov-expire')).user;
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const s = (await h.api().post(`/api/v1/admin/users/${target.id}/moderation-actions`).set(auth(adminA)).send({ scope: 'SYSTEM', action: 'SUSPEND', reason: 'Cooling-off period', expiresAt: until, idempotencyKey: key() }).expect(201)).body.data;
    const dup = await h.api().post(`/api/v1/admin/users/${target.id}/moderation-actions`).set(auth(adminB)).send({ scope: 'SYSTEM', action: 'SUSPEND', reason: 'Second suspension', expiresAt: until, idempotencyKey: key() }).expect(409);
    expect(dup.body.error.code).toBe('ALREADY_SUSPENDED');
    await h.api().get('/api/v1/user/organizations').set(auth(target)).expect(403);

    await h.prisma.userRestriction.update({ where: { id: s.restriction.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    // An overdue suspension no longer blocks even before the worker runs.
    await h.api().get('/api/v1/user/organizations').set(auth(target)).expect(200);
    await h.app.get(ModerationService).expire();
    expect((await h.prisma.userRestriction.findUniqueOrThrow({ where: { id: s.restriction.id } })).state).toBe('EXPIRED');
    expect(await h.prisma.auditLog.count({ where: { eventType: 'moderation.system.expire', targetId: target.id } })).toBe(1);
  });

  it('requires recent MFA for high-risk actions when step-up is on (AT-004)', async () => {
    process.env.ADMIN_STEP_UP = 'on';
    try {
      const target = (await h.onboard('gov-stepup')).user;
      const send = (bearer: string) => h.api().post(`/api/v1/admin/users/${target.id}/moderation-actions`).set({ authorization: bearer }).send({ scope: 'MARKETPLACE', action: 'BAN', reason: 'Counterfeit listings', idempotencyKey: key() });
      // Without two-factor the admin console itself is closed (V4 guide §4).
      const noMfa = await send(adminA.bearer).expect(403);
      expect(noMfa.body.error.code).toBe('MFA_REQUIRED');
      const stale = `Bearer ${await h.token(adminA.authSubject, { twoFactorEnabled: true, auth_time: Math.floor(Date.now() / 1000) - 3600 })}`;
      expect((await send(stale).expect(403)).body.error.code).toBe('STEP_UP_REQUIRED');
      const fresh = `Bearer ${await h.token(adminA.authSubject, { twoFactorEnabled: true, auth_time: Math.floor(Date.now() / 1000) - 60, sid: 'sess-1' })}`;
      await send(fresh).expect(201);
      // Warnings do not need step-up (two-factor on, older sign-in).
      await h.api().post(`/api/v1/admin/users/${target.id}/moderation-actions`).set({ authorization: stale }).send({ scope: 'SYSTEM', action: 'WARN', reason: 'Spam messages', idempotencyKey: key() }).expect(201);
    } finally {
      delete process.env.ADMIN_STEP_UP;
    }
  });

  it('grants Super Admin only through two-person approval (AT-006)', async () => {
    const candidate = await h.provision('gov-candidate');
    const role = await h.prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    const direct = await h.api().post('/api/v1/admin/access-assignments').set(auth(adminA)).send({ userId: candidate.id, roleId: role.id, scopeType: 'GLOBAL' }).expect(403);
    expect(direct.body.error.code).toBe('SUPER_ADMIN_GRANT_REQUIRES_APPROVAL');
    await h.api().post('/api/v1/admin/super-admins/requests').set(auth(adminA)).send({ userId: adminA.id, reason: 'I want more access' }).expect(403);
    await h.api().post('/api/v1/admin/super-admins/requests').set(auth(customer)).send({ userId: candidate.id, reason: 'Customer trying to elevate' }).expect(403);

    const req = (await h.api().post('/api/v1/admin/super-admins/requests').set(auth(adminA)).send({ userId: candidate.id, reason: 'Second operator for on-call rotation' }).expect(201)).body.data;
    expect((await h.api().post(`/api/v1/admin/super-admins/requests/${req.id}/decision`).set(auth(adminA)).send({ decision: 'APPROVE', note: 'approving my own' }).expect(403)).body.error.code).toBe('INDEPENDENT_APPROVAL_REQUIRED');
    await h.api().post(`/api/v1/admin/super-admins/requests/${req.id}/decision`).set(auth(adminB)).send({ decision: 'APPROVE', note: 'Confirmed with the owner' }).expect(200);
    expect(await h.prisma.roleAssignment.count({ where: { userId: candidate.id, roleId: role.id, revokedAt: null } })).toBe(1);
    expect(await h.prisma.auditLog.count({ where: { eventType: 'access.super_admin.grant', targetId: candidate.id } })).toBe(1);
  });

  it('builds the Customer 360 profile from authoritative tables and audits the view (AT-008)', async () => {
    const p = (await h.api().get(`/api/v1/admin/customers/${customer.id}/360`).set(auth(adminA)).expect(200)).body.data;
    expect(p.identity).toMatchObject({ id: customer.id, adminRoles: [] });
    expect(p.workspaces.items.length).toBeGreaterThanOrEqual(1);
    expect(p.moderation.history.length).toBeGreaterThanOrEqual(1);
    expect(p.marketplace).toHaveProperty('sellerBalance');
    expect(JSON.stringify(p)).not.toContain('stripeAccountId');
    expect(await h.prisma.auditLog.count({ where: { eventType: 'customer360.view', targetId: customer.id } })).toBeGreaterThanOrEqual(1);
  });
});
