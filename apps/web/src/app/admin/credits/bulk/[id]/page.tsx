import { notFound } from 'next/navigation';
import { Layers } from 'lucide-react';
import { KeyValue, Notice, Panel } from '@/components/ui';
import { ActionButton } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, userLabel } from '@/lib/admin-data';
import { getAppContext } from '@/lib/project';
import { BATCH_TONE, batchStatus, type Batch } from '@/lib/credit-batches';

export const metadata = { title: 'Bulk Credit Batch' };

type Detail = Batch & { rows: { id: string; status: string; failureReason: string | null; balanceBefore: string | null; balanceAfter: string | null; approvedAt: string | null; workspace: { id: string; name: string } }[] };
const ROW_TONE: Record<string, 'green' | 'amber' | 'red' | 'slate' | 'blue'> = { APPLIED: 'green', PENDING_REVIEW: 'amber', APPROVED: 'blue', FAILED: 'red', REJECTED: 'slate' };

/** One bulk credit batch: review, per-workspace outcomes and retry of failed rows. */
export default async function BulkBatchPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [b, { me }] = await Promise.all([adminGet<Detail>(`/admin/credit-batches/${id}`), getAppContext()]);
  if (!b) notFound();
  const own = me?.id === b.requester?.id;
  return (
    <AdminList
      section="Billing & Credits"
      title={`Bulk grant · ${b.reasonCode}`}
      description={b.internalNote}
      metrics={[
        { label: 'Status', icon: <Layers size={24} />, tone: 'blue', value: <StatusPill tone={BATCH_TONE[b.status]}>{batchStatus(b.status)}</StatusPill> },
        { label: 'Recipients', icon: <Layers size={24} />, tone: 'purple', value: b.total },
        { label: 'Applied', icon: <Layers size={24} />, tone: 'green', value: b.applied },
        { label: 'Failed', icon: <Layers size={24} />, tone: 'red', value: b.failed },
      ]}
      basePath={`/admin/credits/bulk/${b.id}`}
      search="Recipients"
      columns={['Workspace', 'Outcome', 'Balance']}
      rows={b.rows.map((r) => [
        <b key="w">{r.workspace.name}</b>,
        <span key="s">
          <StatusPill tone={ROW_TONE[r.status] ?? 'slate'}>{r.status.toLowerCase().replace('_', ' ')}</StatusPill>
          {r.failureReason && <small style={{ display: 'block', color: 'var(--muted)' }}>{r.failureReason}</small>}
        </span>,
        r.balanceBefore !== null && r.balanceAfter !== null ? `${Number(r.balanceBefore).toLocaleString('en-US')} → ${Number(r.balanceAfter).toLocaleString('en-US')}` : '—',
      ])}
      empty={{ icon: <Layers size={40} />, title: 'No recipients', text: '' }}
    >
      <Panel title="Batch">
        <KeyValue label="Per recipient" value={`+${Number(b.amount).toLocaleString('en-US')} ${b.type === 'PROMOTIONAL_CREDIT' ? 'promotional credits' : 'credits'}`} />
        <KeyValue label="Expires" value={b.expiresAt ? dateTime(b.expiresAt) : 'No expiry'} />
        <KeyValue label="Requested" value={`${b.requester ? userLabel(b.requester) : '—'} · ${dateTime(b.createdAt)}`} />
        <KeyValue label="Reviewed" value={b.reviewer ? `${userLabel(b.reviewer)} · ${b.reviewedAt ? dateTime(b.reviewedAt) : ''}` : 'Not yet'} />
        {b.status === 'PENDING_REVIEW' &&
          (own ? (
            <Notice tone="neutral">Another administrator must review this batch.</Notice>
          ) : (
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <ActionButton path={`/admin/credit-batches/${b.id}/review`} body={{ approve: true }} confirm={`Grant ${Number(b.amount).toLocaleString('en-US')} credits to each of ${b.total} workspaces?`}>
                Approve and apply
              </ActionButton>
              <ActionButton variant="ghost" path={`/admin/credit-batches/${b.id}/review`} body={{ approve: false }}>
                Reject
              </ActionButton>
            </div>
          ))}
        {b.status === 'APPLYING' && <Notice tone="blue">Applying in the background. Refresh to see progress.</Notice>}
        {b.status === 'PARTIAL' && (
          <div style={{ marginTop: 12 }}>
            <Notice tone="amber">{b.failed} recipient(s) were not credited. Fix the cause shown on each row, then retry only those rows.</Notice>
            {!own && (
              <ActionButton path={`/admin/credit-batches/${b.id}/retry`} confirm="Retry the failed rows?">
                Retry failed rows
              </ActionButton>
            )}
          </div>
        )}
      </Panel>
    </AdminList>
  );
}
