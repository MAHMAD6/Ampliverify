import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { ProviderBudgetService } from '../../src/ops/provider-budget.service';

/**
 * Operations (WP6): backup runs reported with a shared secret, recovery
 * drills against non-production environments (AT-064), provider spending
 * caps that pause a feature and alert once (AT-066), and fraud signals.
 */
describe('Operations', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let admin: TestUser;
  let customer: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const report = { kind: 'postgres-test', status: 'SUCCEEDED', startedAt: new Date(Date.now() - 60_000).toISOString(), finishedAt: new Date().toISOString(), sizeBytes: 1024, checksum: 'abc123' };

  beforeAll(async () => {
    h = await startApp({ BACKUP_REPORT_SECRET: 'backup-secret-for-tests', OPS_RPO_MINUTES: '1440', OPS_RTO_MINUTES: '240' });
    admin = await h.provision('ops-admin');
    await grantGlobal(h.prisma, admin.id, 'SUPER_ADMIN');
    customer = await h.provision('ops-customer');
  });
  afterAll(async () => {
    await h?.prisma.providerBudget.deleteMany({ where: { provider: 'pagespeed' } });
    await h?.close();
  });

  it('records backups only from the backup job and drills only outside production (AT-064)', async () => {
    await h.api().post('/api/v1/internal/ops/backups').send(report).expect(401);
    await h.api().post('/api/v1/internal/ops/backups').set('x-backup-secret', 'wrong').send(report).expect(401);
    const { id } = (await h.api().post('/api/v1/internal/ops/backups').set('x-backup-secret', 'backup-secret-for-tests').send(report).expect(201)).body.data;
    await h.api().get('/api/v1/admin/ops/backups').set(auth(customer)).expect(403);
    const b = (await h.api().get('/api/v1/admin/ops/backups').set(auth(admin)).expect(200)).body.data;
    expect(b.targets).toEqual({ rpoMinutes: 1440, rtoMinutes: 240 });
    expect(b.kinds.find((k: { kind: string }) => k.kind === 'postgres-test')).toMatchObject({ withinRpo: true });

    const drill = (environment: string) =>
      h.api().post('/api/v1/admin/ops/recovery-drills').set(auth(admin)).send({ backupRunId: id, environment, startedAt: new Date(Date.now() - 3_600_000).toISOString(), restoredAt: new Date().toISOString(), rpoMinutes: 600, rtoMinutes: 60, outcome: 'PASSED', checks: 'Row counts match; sign-in and checkout smoke tests passed.' });
    expect((await drill('production').expect(400)).body.error.code).toBe('ENVIRONMENT_INVALID');
    await drill('staging').expect(201);
    const after = (await h.api().get('/api/v1/admin/ops/backups').set(auth(admin)).expect(200)).body.data;
    expect(after.drills[0]).toMatchObject({ environment: 'staging', meetsTargets: true });
    await expect(h.prisma.backupRun.delete({ where: { id } })).rejects.toThrow();
  });

  it('pauses a provider once its monthly cap is reached and alerts once (AT-066)', async () => {
    const budgets = h.app.get(ProviderBudgetService);
    await h.api().put('/api/v1/admin/ops/budgets').set(auth(admin)).send({ provider: 'pagespeed', capMinor: 100, capUnits: 5, mode: 'BLOCK', note: 'Both caps' }).expect(400);
    await h.api().put('/api/v1/admin/ops/budgets').set(auth(customer)).send({ provider: 'pagespeed', capUnits: 2, mode: 'BLOCK', note: 'Monthly limit' }).expect(403);
    const used = await h.prisma.providerEvent.count({ where: { provider: 'pagespeed', createdAt: { gte: new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)) } } });
    await h.api().put('/api/v1/admin/ops/budgets').set(auth(admin)).send({ provider: 'pagespeed', capUnits: used + 2, mode: 'BLOCK', note: 'Monthly limit agreed with finance' }).expect(200);
    await expect(budgets.assertWithin('pagespeed')).resolves.toBeUndefined();

    await h.prisma.providerEvent.createMany({ data: [0, 1].map(() => ({ provider: 'pagespeed', operation: 'test.psi', status: 'ok' })) });
    budgets.invalidate('pagespeed');
    await expect(budgets.assertWithin('pagespeed')).rejects.toMatchObject({ response: { code: 'PROVIDER_BUDGET_EXCEEDED' } });
    await expect(budgets.assertWithin('pagespeed')).rejects.toThrow();
    const row = await h.prisma.providerBudget.findUniqueOrThrow({ where: { provider: 'pagespeed' } });
    expect(await h.prisma.auditLog.count({ where: { eventType: 'ops.budget.exceeded', targetId: row.id } })).toBe(1);

    const list = (await h.api().get('/api/v1/admin/ops/budgets').set(auth(admin)).expect(200)).body.data;
    expect(list.budgets.find((x: { provider: string }) => x.provider === 'pagespeed')).toMatchObject({ exceeded: true, unit: 'calls' });

    // ALERT mode keeps the feature available.
    await h.api().put('/api/v1/admin/ops/budgets').set(auth(admin)).send({ provider: 'pagespeed', capUnits: 1, mode: 'ALERT', note: 'Alert only during launch' }).expect(200);
    await expect(budgets.assertWithin('pagespeed')).resolves.toBeUndefined();
  });

  it('tests storage end to end and reports integrations without secrets', async () => {
    await h.api().post('/api/v1/admin/ops/storage/test').set(auth(customer)).expect(403);
    const probe = (await h.api().post('/api/v1/admin/ops/storage/test').set(auth(admin)).expect(201)).body.data;
    expect(probe).toMatchObject({ driver: 'local', ok: true, steps: [{ ok: true }, { ok: true }, { ok: true }] });
    expect(probe.steps.map((s: { step: string }) => s.step)).toEqual(['write', 'read', 'delete']);
    const list = (await h.api().get('/api/v1/admin/ops/integrations').set(auth(admin)).expect(200)).body.data;
    expect(list.find((i: { key: string }) => i.key === 'backups')).toMatchObject({ configured: true });
    expect(JSON.stringify(list)).not.toContain('backup-secret-for-tests');
  });

  it('lists fraud and abuse signals for staff only', async () => {
    await h.api().get('/api/v1/admin/ops/fraud').set(auth(customer)).expect(403);
    const f = (await h.api().get('/api/v1/admin/ops/fraud').set(auth(admin)).expect(200)).body.data;
    expect(f).toEqual(expect.objectContaining({ paymentDisputes: expect.any(Array), openCases: expect.any(Array), failedPayouts: expect.any(Array), referralBursts: expect.any(Array), usageSpikes: expect.any(Array) }));
  });
});
