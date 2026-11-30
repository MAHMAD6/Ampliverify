import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { ContentWorkflowService } from '../../src/cms/content-workflow.service';

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

/**
 * Content workflow (V12 WP5; Business Rules §9): edits to published articles
 * become draft revisions (AT-052), approved revisions publish or schedule
 * (AT-051), trash keeps vacancies' applications and restores with an audit
 * event (AT-053, AT-054), purge is two-person and refused under legal hold
 * (AT-055), and shared media is reference-checked before deletion (AT-057).
 */
describe('Content workflow', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let admin: TestUser;
  let writer: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const slug = `wf-${Date.now()}`;
  const publicBody = async () => (await h.api().get(`/api/v1/public/blog/${slug}`).expect(200)).body.data;

  beforeAll(async () => {
    h = await startApp();
    admin = await h.provision('cwf-admin');
    await grantGlobal(h.prisma, admin.id, 'SUPER_ADMIN');
    writer = await h.provision('cwf-writer');
    const role = await h.prisma.role.upsert({ where: { key: 'TEST_CMS_WRITER' }, create: { key: 'TEST_CMS_WRITER', name: 'Test content writer' }, update: {} });
    const manage = await h.prisma.permission.findUniqueOrThrow({ where: { key: 'cms.manage' } });
    await h.prisma.rolePermission.upsert({ where: { roleId_permissionId: { roleId: role.id, permissionId: manage.id } }, create: { roleId: role.id, permissionId: manage.id }, update: {} });
    await grantGlobal(h.prisma, writer.id, 'TEST_CMS_WRITER');
  });
  afterAll(async () => {
    await h?.close();
  });

  let postId: string;

  it('lets only publishers make content live', async () => {
    expect((await h.api().post('/api/v1/admin/content/blog').set(auth(writer)).send({ title: 'Workflow', slug, body: 'v1', status: 'PUBLISHED' }).expect(403)).body.error.code).toBe('PUBLISH_PERMISSION_REQUIRED');
    postId = (await h.api().post('/api/v1/admin/content/blog').set(auth(writer)).send({ title: 'Workflow', slug, body: 'v1' }).expect(201)).body.data.id;
    await h.api().patch(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).send({ status: 'PUBLISHED' }).expect(403);
    await h.api().patch(`/api/v1/admin/content/blog/${postId}`).set(auth(admin)).send({ status: 'PUBLISHED' }).expect(200);
    expect((await publicBody()).body).toBe('v1');
    expect(await h.prisma.contentRevision.count({ where: { contentId: postId, state: 'PUBLISHED' } })).toBe(1);
  });

  it('keeps the live version while an edit is drafted and reviewed (AT-052, AT-051)', async () => {
    const edit = (body: Record<string, unknown>) => h.api().patch(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).send({ status: 'PUBLISHED', ...body });
    await edit({ title: 'Workflow v2', body: 'v2' }).expect(200);
    await edit({ title: 'Workflow v2', body: 'v2' }).expect(200); // unchanged save: same draft
    const live = await publicBody();
    expect(live).toMatchObject({ title: 'Workflow', body: 'v1' });
    const article = (await h.api().get(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).expect(200)).body.data;
    expect(article.body).toBe('v1');
    expect(article.revision).toMatchObject({ state: 'DRAFT', title: 'Workflow v2', body: 'v2', version: 2 });
    const revId = article.revision.id;

    await h.api().post(`/api/v1/admin/content-revisions/${revId}/publish`).set(auth(admin)).send({}).expect(409); // not approved yet
    await h.api().post(`/api/v1/admin/content-revisions/${revId}/submit`).set(auth(writer)).expect(201);
    await h.api().post(`/api/v1/admin/content-revisions/${revId}/review`).set(auth(writer)).send({ approve: true, note: 'Looks good' }).expect(403);
    await h.api().post(`/api/v1/admin/content-revisions/${revId}/review`).set(auth(admin)).send({ approve: true, note: 'Looks good' }).expect(201);
    await h.api().post(`/api/v1/admin/content-revisions/${revId}/publish`).set(auth(admin)).send({}).expect(201);
    expect(await publicBody()).toMatchObject({ title: 'Workflow v2', body: 'v2' });
    const states = await h.prisma.contentRevision.findMany({ where: { contentId: postId }, orderBy: { version: 'asc' } });
    expect(states.map((r) => r.state)).toEqual(['SUPERSEDED', 'PUBLISHED']);
  });

  it('publishes scheduled revisions when due and restores earlier versions as drafts', async () => {
    await h.api().patch(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).send({ status: 'PUBLISHED', body: 'v3' }).expect(200);
    const rev = await h.prisma.contentRevision.findFirstOrThrow({ where: { contentId: postId, state: 'DRAFT' } });
    await h.api().post(`/api/v1/admin/content-revisions/${rev.id}/submit`).set(auth(writer)).expect(201);
    await h.api().post(`/api/v1/admin/content-revisions/${rev.id}/review`).set(auth(admin)).send({ approve: true, note: 'Approved' }).expect(201);
    await h.api().post(`/api/v1/admin/content-revisions/${rev.id}/publish`).set(auth(admin)).send({ scheduledFor: new Date(Date.now() + 3_600_000).toISOString() }).expect(201);
    const svc = h.app.get(ContentWorkflowService);
    expect(await svc.publishDue()).toBe(0);
    expect((await publicBody()).body).toBe('v2');
    await h.prisma.contentRevision.update({ where: { id: rev.id }, data: { scheduledFor: new Date(Date.now() - 1000) } });
    expect(await svc.publishDue()).toBe(1);
    expect((await publicBody()).body).toBe('v3');

    const v1 = await h.prisma.contentRevision.findFirstOrThrow({ where: { contentId: postId, version: 1 } });
    const draft = (await h.api().post(`/api/v1/admin/content-revisions/${v1.id}/restore`).set(auth(writer)).expect(201)).body.data;
    expect(draft.state).toBe('DRAFT');
    expect((await h.api().get(`/api/v1/admin/content-revisions/${draft.id}`).set(auth(writer)).expect(200)).body.data.body).toBe('v1');
    expect((await publicBody()).body).toBe('v3');
    await h.api().post(`/api/v1/admin/content-revisions/${v1.id}/restore`).set(auth(writer)).expect(409); // one open draft at a time
    await h.api().post(`/api/v1/admin/content-revisions/${draft.id}/discard`).set(auth(writer)).expect(201);
  });

  it('moves content and vacancies to the trash and restores them with an audit event (AT-053, AT-054)', async () => {
    await h.api().delete(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).expect(409); // unpublish first
    await h.api().patch(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).send({ status: 'DRAFT' }).expect(200);
    await h.api().get(`/api/v1/public/blog/${slug}`).expect(404);
    await h.api().delete(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).expect(200);
    const list = (await h.api().get('/api/v1/admin/content/blog').set(auth(writer)).expect(200)).body.data;
    expect(list.some((r: { id: string }) => r.id === postId)).toBe(false);
    const trash = (await h.api().get('/api/v1/admin/content-trash').set(auth(writer)).expect(200)).body.data;
    const item = trash.find((t: { contentId: string }) => t.contentId === postId);
    expect(item).toMatchObject({ kind: 'BLOG', previousStatus: 'DRAFT' });
    await h.api().post(`/api/v1/admin/content-trash/${item.id}/restore`).set(auth(writer)).expect(201);
    expect((await h.prisma.blogPost.findUniqueOrThrow({ where: { id: postId } })).status).toBe('DRAFT');
    expect(await h.prisma.auditLog.count({ where: { eventType: 'content.restore', targetId: postId } })).toBe(1);

    const job = (await h.api().post('/api/v1/admin/jobs').set(auth(admin)).send({ title: 'Trash Engineer', employmentType: 'FULL_TIME', description: 'Join', status: 'PUBLISHED' }).expect(201)).body.data;
    await h.api().get(`/api/v1/public/careers/${job.slug}`).expect(200);
    await h.api().delete(`/api/v1/admin/jobs/${job.id}`).set(auth(admin)).expect(200);
    await h.api().get(`/api/v1/public/careers/${job.slug}`).expect(404);
    expect(await h.prisma.jobOpening.count({ where: { id: job.id } })).toBe(1);
  });

  it('purges only on a second administrator and never under legal hold (AT-055)', async () => {
    await h.api().delete(`/api/v1/admin/content/blog/${postId}`).set(auth(writer)).expect(200);
    const item = await h.prisma.contentTrashItem.findFirstOrThrow({ where: { contentId: postId, restoredAt: null, purgedAt: null } });
    const hold = (on: boolean, u = admin) => h.api().post(`/api/v1/admin/content-trash/${item.id}/legal-hold`).set(auth(u)).send({ hold: on, reason: 'Litigation hold 2026-11' });
    await hold(true, writer).expect(403);
    await hold(true).expect(201);
    expect((await h.api().post(`/api/v1/admin/content-trash/${item.id}/purge-request`).set(auth(writer)).send({ reason: 'Duplicate article' }).expect(403)).body.error.code).toBe('LEGAL_HOLD');
    await hold(false).expect(201);
    await h.api().post(`/api/v1/admin/content-trash/${item.id}/purge-request`).set(auth(writer)).send({ reason: 'Duplicate article' }).expect(201);
    await h.api().post(`/api/v1/admin/content-trash/${item.id}/purge`).set(auth(writer)).expect(403); // no purge permission
    await hold(true).expect(201);
    expect((await h.api().post(`/api/v1/admin/content-trash/${item.id}/purge`).set(auth(admin)).expect(403)).body.error.code).toBe('LEGAL_HOLD');
    await hold(false).expect(201);
    await h.api().post(`/api/v1/admin/content-trash/${item.id}/purge`).set(auth(admin)).expect(201);
    expect(await h.prisma.blogPost.count({ where: { id: postId } })).toBe(0);
    expect(await h.prisma.contentRevision.count({ where: { contentId: postId } })).toBe(0);
    await expect(h.prisma.contentTrashItem.delete({ where: { id: item.id } })).rejects.toThrow();
    expect(await h.prisma.auditLog.count({ where: { eventType: 'content.purge', targetId: postId } })).toBe(1);
  });

  it('checks references before deleting shared media (AT-056, AT-057)', async () => {
    await h.api().post('/api/v1/admin/media').set(auth(writer)).attach('file', Buffer.from('<svg onload="x"/>'), 'x.png').expect(400);
    const media = (await h.api().post('/api/v1/admin/media').set(auth(writer)).attach('file', PNG, 'pixel.png').expect(201)).body.data;
    expect(media.scanResult).toBe('NOT_SCANNED');
    const post = (await h.api().post('/api/v1/admin/content/blog').set(auth(writer)).send({ title: 'Uses media', body: `![x](/media/${media.id})` }).expect(201)).body.data;
    expect((await h.api().delete(`/api/v1/admin/media/${media.id}`).set(auth(writer)).expect(409)).body.error.code).toBe('MEDIA_IN_USE');
    await h.api().patch(`/api/v1/admin/content/blog/${post.id}`).set(auth(writer)).send({ body: 'No image' }).expect(200);
    await h.api().delete(`/api/v1/admin/media/${media.id}`).set(auth(writer)).expect(200);
  });
});
