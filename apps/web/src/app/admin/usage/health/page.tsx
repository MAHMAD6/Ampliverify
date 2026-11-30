import Link from 'next/link';
import { DataTable, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';

export const metadata = { title: 'API Health' };

type Row = { provider: string; configured: boolean | null; calls24h: number; failed24h: number; errorRate: number | null; p95Ms: number | null; lastOkAt: string | null; lastFailureAt: string | null; failuresByStatus: { status: string; count: number }[] };

const LABEL: Record<string, string> = { openai: 'OpenAI', dataforseo: 'DataForSEO', google: 'Google (Search Console / Analytics)', pagespeed: 'Google PageSpeed' };
const PAGE: Record<string, string> = { openai: 'openai', dataforseo: 'dataforseo', google: 'google', pagespeed: 'google' };

function state(r: Row): { tone: 'green' | 'amber' | 'red' | 'slate'; text: string } {
  if (r.configured === false) return { tone: 'slate', text: 'not configured' };
  if (!r.calls24h) return { tone: 'slate', text: 'no calls' };
  if ((r.errorRate ?? 0) >= 0.25) return { tone: 'red', text: 'failing' };
  if ((r.errorRate ?? 0) >= 0.05) return { tone: 'amber', text: 'degraded' };
  return { tone: 'green', text: 'healthy' };
}

/** API Health (V12 AI & API Administration): outcome of real provider calls over the last 24 hours. */
export default async function ApiHealthPage() {
  const rows = await adminGet<Row[]>('/admin/api-health');
  return (
    <>
      <AdminHeader section="AI & API Administration" title="API Health" description="External provider calls in the last 24 hours, from recorded call outcomes." />
      {!rows ? (
        <Notice tone="amber" title="Health unavailable">
          Your account cannot read system health, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <Panel title="Providers">
            <DataTable
              columns={['Provider', 'Status', 'Calls (24h)', 'Failed', 'p95 latency', 'Last success', 'Last failure']}
              rows={rows.map((r) => {
                const s = state(r);
                return [
                  PAGE[r.provider] ? (
                    <Link key="p" href={`/admin/usage/providers/${PAGE[r.provider]}`} style={{ color: 'var(--blue)' }}>
                      {LABEL[r.provider] ?? r.provider}
                    </Link>
                  ) : (
                    (LABEL[r.provider] ?? r.provider)
                  ),
                  <StatusPill key="s" tone={s.tone}>
                    {s.text}
                  </StatusPill>,
                  r.calls24h.toLocaleString('en-US'),
                  <span key="f">
                    {r.failed24h.toLocaleString('en-US')}
                    {r.failuresByStatus.length > 0 && <small style={{ display: 'block', color: 'var(--muted)' }}>{r.failuresByStatus.map((f) => `${f.status.replace(/_/g, ' ')} ×${f.count}`).join(', ')}</small>}
                  </span>,
                  r.p95Ms != null ? `${r.p95Ms} ms` : '—',
                  r.lastOkAt ? dateTime(r.lastOkAt) : '—',
                  r.lastFailureAt ? dateTime(r.lastFailureAt) : '—',
                ];
              })}
            />
          </Panel>
          <Notice tone="blue" title="How status is judged">
            Degraded at 5% failed calls and failing at 25% in the last 24 hours. Providers without calls show no status; this page does not send test requests.
          </Notice>
        </div>
      )}
    </>
  );
}
