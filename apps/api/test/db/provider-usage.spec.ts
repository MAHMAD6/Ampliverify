import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';

/** AI & API Administration: per-provider usage and API health from recorded calls only. */
describe('Provider usage and API health', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let admin: TestUser;
  let customer: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });

  beforeAll(async () => {
    h = await startApp();
    admin = await h.provision('prov-admin');
    await grantGlobal(h.prisma, admin.id, 'SUPER_ADMIN');
    customer = await h.provision('prov-customer');
    await h.prisma.providerEvent.createMany({
      data: [
        { provider: 'dataforseo', operation: 'test.serp', status: 'ok', latencyMs: 100 },
        { provider: 'dataforseo', operation: 'test.serp', status: 'ok', latencyMs: 300 },
        { provider: 'dataforseo', operation: 'test.serp', status: 'http_500', latencyMs: 900 },
      ],
    });
    await h.prisma.providerUsage.create({ data: { provider: 'dataforseo', operation: 'test.serp', costMinor: 12n, currency: 'USD' } });
  });
  afterAll(async () => {
    await h?.close();
  });

  it('reports one provider and refuses unknown providers and customers', async () => {
    await h.api().get('/api/v1/admin/usage/providers/dataforseo').set(auth(customer)).expect(403);
    await h.api().get('/api/v1/admin/usage/providers/nope').set(auth(admin)).expect(404);
    const u = (await h.api().get('/api/v1/admin/usage/providers/dataforseo?days=7').set(auth(admin)).expect(200)).body.data;
    const op = u.operations.find((o: { operation: string }) => o.operation === 'test.serp');
    expect(op).toMatchObject({ costMinor: '12', currency: 'USD', calls: 1 });
    const failed = u.outcomes.find((o: { status: string }) => o.status === 'http_500');
    expect(failed.count).toBeGreaterThanOrEqual(1);
    expect(u.recentFailures[0]).toMatchObject({ provider: 'dataforseo', status: 'http_500' });
    expect(u.latency[0].p95).toBeGreaterThanOrEqual(u.latency[0].p50);
  });

  it('summarises API health for the last day', async () => {
    const rows = (await h.api().get('/api/v1/admin/api-health').set(auth(admin)).expect(200)).body.data as { provider: string; calls24h: number; failed24h: number; configured: boolean | null }[];
    const d = rows.find((r) => r.provider === 'dataforseo')!;
    expect(d.calls24h).toBeGreaterThanOrEqual(3);
    expect(d.failed24h).toBeGreaterThanOrEqual(1);
    expect(rows.map((r) => r.provider)).toEqual(expect.arrayContaining(['openai', 'dataforseo', 'google', 'pagespeed']));
  });
});
