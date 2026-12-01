import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';

/**
 * Administrator Invitations: the role is granted only to a signed-in account
 * with the invited email, once, on the inviter's authority; Super Admin is
 * never granted by invitation.
 */
describe('Administrator invitations', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let owner: TestUser;
  let invitee: TestUser;
  let stranger: TestUser;
  let adminRoleId: string;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const emailOf = async (u: TestUser) => (await h.prisma.user.findUniqueOrThrow({ where: { id: u.id } })).email;

  beforeAll(async () => {
    h = await startApp();
    owner = await h.provision('inv-owner');
    await grantGlobal(h.prisma, owner.id, 'SUPER_ADMIN');
    invitee = await h.provision('inv-invitee');
    stranger = await h.provision('inv-stranger');
    adminRoleId = (await h.prisma.role.findUniqueOrThrow({ where: { key: 'ADMIN' } })).id;
  });
  afterAll(async () => {
    await h?.close();
  });

  it('grants the invited role once, only to the invited address', async () => {
    const superRole = await h.prisma.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
    const email = await emailOf(invitee);
    await h.api().post('/api/v1/admin/admin-invitations').set(auth(stranger)).send({ email, roleId: adminRoleId, note: 'New support lead' }).expect(403);
    expect((await h.api().post('/api/v1/admin/admin-invitations').set(auth(owner)).send({ email, roleId: superRole.id, note: 'Second owner' }).expect(403)).body.error.code).toBe('SUPER_ADMIN_GRANT_REQUIRES_APPROVAL');

    const inv = (await h.api().post('/api/v1/admin/admin-invitations').set(auth(owner)).send({ email: email.toUpperCase(), roleId: adminRoleId, note: 'New support lead' }).expect(201)).body.data;
    expect(inv.emailed).toBe(true); // EMAIL_LOG_ONLY in tests
    await h.api().post('/api/v1/admin/admin-invitations').set(auth(owner)).send({ email, roleId: adminRoleId, note: 'Duplicate' }).expect(409);
    const token = new URL(inv.link).searchParams.get('token')!;
    const stored = await h.prisma.adminInvitation.findUniqueOrThrow({ where: { id: inv.id } });
    expect(stored.tokenHash).not.toContain(token);

    expect((await h.api().post('/api/v1/user/admin-invitations/preview').set(auth(stranger)).send({ token }).expect(200)).body.data.emailMatches).toBe(false);
    expect((await h.api().post('/api/v1/user/admin-invitations/accept').set(auth(stranger)).send({ token }).expect(403)).body.error.code).toBe('INVITATION_EMAIL_MISMATCH');
    await h.api().get('/api/v1/admin/admin-invitations').set(auth(invitee)).expect(403);

    await h.api().post('/api/v1/user/admin-invitations/accept').set(auth(invitee)).send({ token }).expect(200);
    const assignment = await h.prisma.roleAssignment.findFirst({ where: { userId: invitee.id, roleId: adminRoleId, revokedAt: null } });
    expect(assignment).not.toBeNull();
    await h.api().post('/api/v1/user/admin-invitations/accept').set(auth(invitee)).send({ token }).expect(404);
    const list = (await h.api().get('/api/v1/admin/admin-invitations').set(auth(owner)).expect(200)).body.data;
    expect(list.find((i: { id: string }) => i.id === inv.id)).toMatchObject({ status: 'ACCEPTED', acceptedBy: invitee.id, assignmentId: assignment!.id });
    expect(JSON.stringify(list)).not.toContain('tokenHash');
  });

  it('revokes an open invitation', async () => {
    const email = await emailOf(stranger);
    const inv = (await h.api().post('/api/v1/admin/admin-invitations').set(auth(owner)).send({ email, roleId: adminRoleId, note: 'Temporary access' }).expect(201)).body.data;
    await h.api().post(`/api/v1/admin/admin-invitations/${inv.id}/revoke`).set(auth(owner)).expect(200);
    await h.api().post(`/api/v1/admin/admin-invitations/${inv.id}/revoke`).set(auth(owner)).expect(409);
    const token = new URL(inv.link).searchParams.get('token')!;
    await h.api().post('/api/v1/user/admin-invitations/accept').set(auth(stranger)).send({ token }).expect(404);
    await expect(h.prisma.adminInvitation.delete({ where: { id: inv.id } })).rejects.toThrow();
  });
});
