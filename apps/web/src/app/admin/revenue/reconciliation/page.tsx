import { AlertTriangle, CheckCircle2, GitCompareArrows, Search } from 'lucide-react';
import { DataTable, Field, Input, Notice, Panel, Select } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { money } from '@/lib/finance';

export const metadata = { title: 'Unified Reconciliation Center' };

type Run = { id: string; periodStart: string; periodEnd: string; status: 'QUEUED' | 'RUNNING' | 'COMPLETED' | 'FAILED'; summary: Record<string, unknown> | null; error: string | null; createdAt: string; completedAt: string | null; _count: { cases: number } };
type Case = { id: string; runId: string; stream: string; kind: string; providerRef: string | null; internalRef: string | null; currency: string | null; providerAmountMinor: string | null; internalAmountMinor: string | null; detail: string; status: 'OPEN' | 'INVESTIGATING' | 'RESOLVED'; resolutionNote: string | null; resolvedAt: string | null; createdAt: string };

const RUN_TONE = { QUEUED: 'slate', RUNNING: 'blue', COMPLETED: 'green', FAILED: 'red' } as const;
const CASE_TONE = { OPEN: 'red', INVESTIGATING: 'amber', RESOLVED: 'green' } as const;
const KIND: Record<string, string> = { MISSING_INTERNAL: 'In Stripe, not recorded here', MISSING_PROVIDER: 'Recorded here, not in Stripe', AMOUNT_MISMATCH: 'Amount differs', STATUS_MISMATCH: 'Status differs' };
const month = (iso: string) => iso.slice(0, 7);

/**
 * Unified Reconciliation Center and Financial Reconciliation (V12; AT-045,
 * AT-046, AT-067). Compares Stripe invoices and payments with AmpliVerify's
 * invoices, credit purchases and marketplace orders. Differences become
 * cases resolved with a note; records are never edited to clear a case.
 */
export default async function ReconciliationPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; run?: string }> }) {
  const { tab = 'open', q, run } = await searchParams;
  const status = tab === 'investigating' ? 'INVESTIGATING' : tab === 'resolved' ? 'RESOLVED' : tab === 'all' || tab === 'runs' ? '' : 'OPEN';
  const [runs, cases] = await Promise.all([
    adminGet<Run[]>('/admin/finance/reconciliation/runs'),
    adminGet<Case[]>(`/admin/finance/reconciliation/cases?${new URLSearchParams({ ...(status ? { status } : {}), ...(run ? { runId: run } : {}) })}`),
  ]);
  const rows = (cases ?? []).filter((c) => matchesQ(q, c.providerRef, c.internalRef, c.detail, c.stream));
  const last = runs?.[0];
  const busy = runs?.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING');
  return (
    <AdminList
      section="Revenue & Financial Management"
      title={tab === 'runs' ? 'Financial Reconciliation' : 'Unified Reconciliation Center'}
      description="Match Stripe invoices and payments against subscription invoices, credit purchases and marketplace orders."
      about={{ title: 'Nothing is auto-cleared', text: 'Every difference stays a case until a finance administrator records how it was resolved. Without a Stripe connection, runs are refused rather than reported as reconciled.' }}
      metrics={[
        { label: 'Last run', icon: <GitCompareArrows size={24} />, tone: 'blue', value: last ? <StatusPill tone={RUN_TONE[last.status]}>{last.status.toLowerCase()}</StatusPill> : runs ? 'Never' : undefined, note: last ? `${month(last.periodStart)} · ${dateTime(last.createdAt)}` : undefined },
        { label: 'Open cases', icon: <AlertTriangle size={24} />, tone: 'red', value: tab === 'open' && !run ? cases?.length : undefined, note: tab === 'open' ? undefined : 'See the Open tab' },
        { label: 'Cases in last run', icon: <Search size={24} />, tone: 'amber', value: last?._count.cases },
        { label: 'Matched in last run', icon: <CheckCircle2 size={24} />, tone: 'green', value: last?.summary ? ['subscription', 'credits', 'marketplace'].reduce((n, k) => n + Number((last.summary?.[k] as { matched?: number } | undefined)?.matched ?? 0), 0) : undefined },
      ]}
      tabs={[
        { key: 'open', label: 'Open' },
        { key: 'investigating', label: 'Investigating' },
        { key: 'resolved', label: 'Resolved' },
        { key: 'all', label: 'All cases' },
        { key: 'runs', label: 'Runs' },
      ]}
      activeTab={tab}
      basePath="/admin/revenue/reconciliation"
      search="Search by Stripe ID, record ID or detail..."
      liveFilters={{ q }}
      columns={['Difference', 'Stripe', 'AmpliVerify', 'Status', 'Action']}
      rows={
        tab === 'runs'
          ? []
          : rows.map((c) => [
              <span key="d" style={{ display: 'block', maxWidth: 320 }}>
                <b>{KIND[c.kind] ?? c.kind}</b> <small style={{ color: 'var(--muted)' }}>· {c.stream}</small>
                <small style={{ display: 'block', color: 'var(--muted)' }}>{c.detail}</small>
              </span>,
              <small key="p">
                {c.providerRef ?? '—'}
                {c.providerAmountMinor && c.currency && <b style={{ display: 'block' }}>{money(c.providerAmountMinor, c.currency)}</b>}
              </small>,
              <small key="i">
                {c.internalRef ?? '—'}
                {c.internalAmountMinor && c.currency && <b style={{ display: 'block' }}>{money(c.internalAmountMinor, c.currency)}</b>}
              </small>,
              <span key="s">
                <StatusPill tone={CASE_TONE[c.status]}>{c.status.toLowerCase()}</StatusPill>
                {c.resolutionNote && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 220 }}>{c.resolutionNote}</small>}
              </span>,
              c.status === 'RESOLVED' ? (
                <small key="a">{c.resolvedAt ? dateTime(c.resolvedAt) : ''}</small>
              ) : (
                <details key="a">
                  <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Update</summary>
                  <ApiForm method="PATCH" path={`/admin/finance/reconciliation/cases/${c.id}`} submitLabel="Save" successMessage="Case updated.">
                    <Select name="status" defaultValue="RESOLVED" aria-label="Case status">
                      <option value="INVESTIGATING">Investigating</option>
                      <option value="RESOLVED">Resolved</option>
                    </Select>
                    <Input name="note" maxLength={2000} placeholder="What was found or done (required to resolve)" aria-label="Note" />
                  </ApiForm>
                </details>
              ),
            ])
      }
      empty={{ icon: <GitCompareArrows size={40} />, title: tab === 'runs' ? 'Runs are listed above' : cases ? 'No cases here' : 'Reconciliation unavailable', text: cases ? 'Differences found by a run appear here.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="Runs check up to 5,000 Stripe objects per stream per period; a truncated run says so in its summary. Resolving a case needs the finance.reconcile permission and is audited."
    >
      <Panel title="Run reconciliation" description="Compares one or more whole months (UTC) with Stripe in the background.">
        {busy ? (
          <Notice tone="blue">A run is in progress. Refresh to see its result.</Notice>
        ) : (
          <ApiForm path="/admin/finance/reconciliation/runs" submitLabel="Start Run" successMessage="Run started. Results appear here when it finishes.">
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <Field label="From month" htmlFor="rc-from">
                <Input id="rc-from" type="month" name="from" data-type="optional" />
              </Field>
              <Field label="To month" htmlFor="rc-to">
                <Input id="rc-to" type="month" name="to" data-type="optional" />
              </Field>
            </div>
          </ApiForm>
        )}
      </Panel>
      {tab === 'runs' && (
        <Panel title="Runs">
          <DataTable
            columns={['Period', 'Status', 'Cases', 'Started', 'Finished']}
            rows={(runs ?? []).map((r) => [
              <a key="p" href={`/admin/revenue/reconciliation?tab=all&run=${r.id}`}>
                {month(r.periodStart)}
                {month(new Date(new Date(r.periodEnd).getTime() - 1).toISOString()) !== month(r.periodStart) ? ` – ${month(new Date(new Date(r.periodEnd).getTime() - 1).toISOString())}` : ''}
              </a>,
              <span key="s">
                <StatusPill tone={RUN_TONE[r.status]}>{r.status.toLowerCase()}</StatusPill>
                {r.error && <small style={{ display: 'block', color: 'var(--muted)' }}>{r.error}</small>}
              </span>,
              r._count.cases,
              dateTime(r.createdAt),
              r.completedAt ? dateTime(r.completedAt) : '—',
            ])}
            empty={<span style={{ color: 'var(--muted)' }}>No runs yet.</span>}
          />
        </Panel>
      )}
    </AdminList>
  );
}
