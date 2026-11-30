import { notFound } from 'next/navigation';
import { Activity, AlertTriangle, DollarSign, Gauge } from 'lucide-react';
import { DataTable, Metric, Notice, Panel, TabNav } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { adminGet, date, dateTime } from '@/lib/admin-data';
import { formatMoney } from '@/lib/format';

const PROVIDERS = {
  openai: { title: 'OpenAI Service Usage', text: 'AI writing and analysis calls: tokens in and out per operation.' },
  dataforseo: { title: 'DataForSEO Usage', text: 'Keyword, SERP and backlink data calls with the cost DataForSEO reports per request.' },
  google: { title: 'Google API Usage', text: 'Search Console, Analytics and PageSpeed calls made for customers and valuations.' },
} as const;
const PERIODS = ['7', '30', '90'];

type ProviderUsage = {
  since: string;
  operations: { provider: string; operation: string; currency: string | null; costMinor: string; inputUnits: number; outputUnits: number; calls: number }[];
  outcomes: { provider: string; status: string; count: number }[];
  daily: { day: string; calls: number; failed: number }[];
  latency: { provider: string; p50: number | null; p95: number | null }[];
  recentFailures: { provider: string; operation: string; status: string; latencyMs: number | null; createdAt: string }[];
};

export async function generateMetadata({ params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  return { title: PROVIDERS[provider as keyof typeof PROVIDERS]?.title ?? 'Provider Usage' };
}

/** One provider's recorded usage (V12 AI & API Administration). Nothing here is estimated. */
export default async function ProviderUsagePage({ params, searchParams }: { params: Promise<{ provider: string }>; searchParams: Promise<{ days?: string }> }) {
  const { provider } = await params;
  const meta = PROVIDERS[provider as keyof typeof PROVIDERS];
  if (!meta) notFound();
  const { days: d = '30' } = await searchParams;
  const days = PERIODS.includes(d) ? d : '30';
  const u = await adminGet<ProviderUsage>(`/admin/usage/providers/${provider}?days=${days}`);
  const calls = u ? u.outcomes.reduce((n, o) => n + o.count, 0) : 0;
  const failed = u ? u.outcomes.filter((o) => o.status !== 'ok').reduce((n, o) => n + o.count, 0) : 0;
  const costs = new Map<string, number>();
  for (const o of u?.operations ?? []) if (o.currency) costs.set(o.currency, (costs.get(o.currency) ?? 0) + Number(o.costMinor));
  return (
    <>
      <AdminHeader section="AI & API Administration" title={meta.title} description={u ? `${meta.text} Since ${date(u.since)}.` : meta.text} />
      <TabNav active={days} tabs={PERIODS.map((p) => ({ key: p, label: `Last ${p} days`, href: `/admin/usage/providers/${provider}?days=${p}` }))} />
      {!u ? (
        <Notice tone="amber" title="Usage unavailable">
          Your account cannot read usage, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16, marginTop: 16 }}>
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))' }}>
            <Metric label="Calls" value={calls.toLocaleString('en-US')} icon={<Activity size={22} />} tone="blue" />
            <Metric label="Failed calls" value={`${failed.toLocaleString('en-US')}${calls ? ` (${((failed / calls) * 100).toFixed(1)}%)` : ''}`} icon={<AlertTriangle size={22} />} tone={failed ? 'amber' : 'green'} />
            <Metric label="Recorded cost" value={[...costs.entries()].map(([c, m]) => formatMoney(String(m), c)).join(' + ') || 'Not reported'} icon={<DollarSign size={22} />} tone="purple" />
            <Metric label="Latency p50 / p95" value={u.latency.length ? u.latency.map((l) => `${l.p50 ?? '—'} / ${l.p95 ?? '—'} ms`).join(' · ') : '—'} icon={<Gauge size={22} />} tone="slate" />
          </div>
          <Panel title="By operation">
            <DataTable
              columns={['Provider', 'Operation', 'Calls', 'Units in / out', 'Recorded cost']}
              rows={u.operations
                .sort((a, b) => b.calls - a.calls)
                .map((o) => [o.provider, o.operation, o.calls.toLocaleString('en-US'), `${o.inputUnits.toLocaleString('en-US')} / ${o.outputUnits.toLocaleString('en-US')}`, o.currency ? formatMoney(o.costMinor, o.currency) : 'Not reported'])}
              empty="No recorded usage in this period."
            />
          </Panel>
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
            <Panel title="Daily calls">
              <DataTable columns={['Day (UTC)', 'Calls', 'Failed']} rows={u.daily.map((r) => [date(r.day), r.calls.toLocaleString('en-US'), r.failed.toLocaleString('en-US')])} empty="No calls in this period." />
            </Panel>
            <Panel title="Outcomes">
              <DataTable columns={['Provider', 'Result', 'Calls']} rows={u.outcomes.map((o) => [o.provider, o.status === 'ok' ? 'Succeeded' : o.status.replace(/_/g, ' '), o.count.toLocaleString('en-US')])} empty="No calls in this period." />
            </Panel>
          </div>
          <Panel title="Recent failures">
            <DataTable columns={['When', 'Provider', 'Operation', 'Result', 'Latency']} rows={u.recentFailures.map((f) => [dateTime(f.createdAt), f.provider, f.operation, f.status.replace(/_/g, ' '), f.latencyMs != null ? `${f.latencyMs} ms` : '—'])} empty="No failed calls recorded." />
          </Panel>
        </div>
      )}
    </>
  );
}
