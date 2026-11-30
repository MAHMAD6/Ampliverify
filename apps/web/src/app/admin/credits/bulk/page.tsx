import Link from 'next/link';
import { randomUUID } from 'node:crypto';
import { CheckCircle2, Clock3, Layers, XCircle } from 'lucide-react';
import { Field, Input, Panel, Select, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ, userLabel } from '@/lib/admin-data';
import { BATCH_TONE, batchStatus, type Batch } from '@/lib/credit-batches';

export const metadata = { title: 'Individual & Bulk Credit Assignment' };


/**
 * Individual & Bulk Credit Assignment (Business Rules §5; AT-017, AT-018).
 * Single grants use Credits & Adjustments; a bulk grant is one batch with a
 * row per workspace, reviewed by a different administrator and applied by a
 * background job that records each row's outcome.
 */
export default async function BulkCreditsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const batches = await adminGet<Batch[]>('/admin/credit-batches');
  const list = batches ?? [];
  const filter: Record<string, (b: Batch) => boolean> = { all: () => true, pending: (b) => b.status === 'PENDING_REVIEW', partial: (b) => b.status === 'PARTIAL', done: (b) => b.status === 'COMPLETED' };
  const rows = list.filter((b) => (filter[tab] ?? filter.all)(b) && matchesQ(q, b.reasonCode, b.internalNote, b.requester?.email));
  return (
    <AdminList
      section="Billing & Credits"
      title="Individual & Bulk Credit Assignment"
      description="Grant credits to many workspaces at once, with a second administrator's review and a result for every recipient."
      about={{ title: 'Single workspace?', text: 'Use Credits & Adjustments for one workspace, debits and corrections. Bulk grants only add credits.' }}
      metrics={[
        { label: 'Batches', icon: <Layers size={24} />, tone: 'blue', value: batches ? list.length : undefined },
        { label: 'Pending review', icon: <Clock3 size={24} />, tone: 'amber', value: batches ? list.filter(filter.pending).length : undefined },
        { label: 'Partly applied', icon: <XCircle size={24} />, tone: 'red', value: batches ? list.filter(filter.partial).length : undefined },
        { label: 'Completed', icon: <CheckCircle2 size={24} />, tone: 'green', value: batches ? list.filter(filter.done).length : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All batches' },
        { key: 'pending', label: 'Pending review' },
        { key: 'partial', label: 'Partly applied' },
        { key: 'done', label: 'Completed' },
      ]}
      activeTab={tab}
      basePath="/admin/credits/bulk"
      search="Search by reason or requester..."
      liveFilters={{ q }}
      columns={['Batch', 'Per recipient', 'Recipients', 'Status', 'Requested', '']}
      rows={rows.map((b) => [
        <span key="r" style={{ display: 'block', maxWidth: 300 }}>
          <b>{b.reasonCode}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>{b.internalNote}</small>
        </span>,
        <span key="a">
          +{Number(b.amount).toLocaleString('en-US')} {b.type === 'PROMOTIONAL_CREDIT' ? 'promotional' : 'credits'}
          {b.expiresAt && <small style={{ display: 'block', color: 'var(--muted)' }}>Expires {dateTime(b.expiresAt)}</small>}
        </span>,
        `${b.applied}/${b.total}${b.failed ? ` · ${b.failed} failed` : ''}`,
        <StatusPill key="s" tone={BATCH_TONE[b.status]}>{batchStatus(b.status)}</StatusPill>,
        <small key="by">
          {b.requester ? userLabel(b.requester) : '—'} · {dateTime(b.createdAt)}
          {b.reviewer && (
            <>
              <br />
              Reviewed by {userLabel(b.reviewer)}
            </>
          )}
        </small>,
        <Link key="o" href={`/admin/credits/bulk/${b.id}`}>
          Open
        </Link>,
      ])}
      empty={{ icon: <Layers size={40} />, title: batches ? 'No bulk grants yet' : 'Bulk grants unavailable', text: batches ? 'Create a batch below.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="Every batch, review and row outcome is in the audit log. Applying a row twice is impossible: each row has its own idempotency key."
    >
      <Panel title="New bulk grant" description="Goes to Pending Review; a different administrator approves it with a recent two-factor sign-in.">
        <ApiForm path="/admin/credit-batches" submitLabel="Submit for Review" resetOnSuccess successMessage="Batch submitted for review." extra={{ idempotencyKey: randomUUID() }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <Field label="Type" htmlFor="cb-type">
              <Select id="cb-type" name="type" defaultValue="PROMOTIONAL_CREDIT">
                <option value="PROMOTIONAL_CREDIT">Promotional credit (expires)</option>
                <option value="CREDIT">Credit</option>
              </Select>
            </Field>
            <Field label="Credits per recipient" htmlFor="cb-amt">
              <Input id="cb-amt" name="amount" type="number" data-type="number" min={1} step="any" required />
            </Field>
            <Field label="Expires" htmlFor="cb-exp" hint="Required for promotional credits.">
              <Input id="cb-exp" name="expiresAt" type="datetime-local" data-type="date" />
            </Field>
            <Field label="Reason code" htmlFor="cb-code">
              <Input id="cb-code" name="reasonCode" required minLength={2} maxLength={60} placeholder="e.g. LAUNCH_PROMO" />
            </Field>
          </div>
          <Field label="Recipients" htmlFor="cb-targets" hint="One workspace ID or account email per line (up to 5,000). An email uses that person's first active workspace. Any unknown recipient stops the whole batch.">
            <Textarea id="cb-targets" name="targets" data-type="list" rows={5} required placeholder={'owner@example.com\n3f1c…-workspace-id'} />
          </Field>
          <Field label="Internal note" htmlFor="cb-note">
            <Textarea id="cb-note" name="internalNote" rows={2} required minLength={3} maxLength={2000} placeholder="Campaign, approval reference or ticket" />
          </Field>
        </ApiForm>
      </Panel>
    </AdminList>
  );
}
