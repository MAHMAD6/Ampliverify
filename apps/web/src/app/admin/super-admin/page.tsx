import { Crown, ShieldCheck } from 'lucide-react';
import { DataTable, Field, Input, Notice, Panel, Select, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, loadUsers } from '@/lib/admin-data';

export const metadata = { title: 'Super Administrator' };

type Person = { id: string; email: string; displayName: string | null };
type Overview = {
  holders: { assignmentId: string; since: string; user: Person & { status: string } }[];
  requests: { id: string; status: string; reason: string; createdAt: string; expiresAt: string; decidedAt: string | null; decisionNote: string | null; user: Person | null; requestedBy: Person | null; decidedBy: Person | null; canDecide: boolean }[];
};

const TONE: Record<string, 'amber' | 'green' | 'red' | 'slate'> = { PENDING: 'amber', APPROVED: 'green', REJECTED: 'red', EXPIRED: 'slate' };

/**
 * Super Administrator (V10 boundary; AT-006). Super Admin is granted only
 * here: one Super Admin proposes, a different Super Admin approves, both with
 * recent MFA; nobody can elevate themselves and the last Super Admin cannot
 * be removed. Requests expire after 72 hours.
 */
export default async function SuperAdminPage() {
  const [data, users] = await Promise.all([adminGet<Overview>('/admin/super-admins'), loadUsers()]);
  if (!data) {
    return (
      <>
        <AdminHeader section="Administration & Access Control" title="Super Administrator" description="Owner-level access with two-person approval." />
        <Notice tone="amber" title="Only Super Admins can open this page.">
          Ask a Super Admin if you need owner-level access.
        </Notice>
      </>
    );
  }
  const holderIds = new Set(data.holders.map((h) => h.user.id));
  const candidates = (users ?? []).filter((u) => u.status === 'ACTIVE' && !holderIds.has(u.id));
  return (
    <>
      <AdminHeader section="Administration & Access Control" title="Super Administrator" description="Owner-level access with two-person approval and recent MFA." />
      <div style={{ display: 'grid', gap: 16 }}>
        <Panel title="Current Super Admins" description="Removing one uses Access Assignments; the last Super Admin cannot be removed." bodyless>
          <DataTable
            columns={['Person', 'Status', 'Since']}
            rows={data.holders.map((h) => [
              <span key="p">
                <Crown size={14} /> <b>{h.user.displayName || h.user.email}</b> <small>{h.user.email}</small>
              </span>,
              h.user.status.toLowerCase(),
              dateTime(h.since),
            ])}
            empty="None."
          />
        </Panel>
        <Panel title="Propose a new Super Admin" description="A different Super Admin must approve within 72 hours.">
          <ApiForm path="/admin/super-admins/requests" submitLabel="Send for approval" successMessage="Request sent for approval." revalidate={['/admin/super-admin']} resetOnSuccess>
            <Field label="Person">
              <Select name="userId" required defaultValue="">
                <option value="" disabled>
                  Choose an active account
                </option>
                {candidates.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.displayName ? `${u.displayName} (${u.email})` : u.email}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Why does this person need Super Admin access?">
              <Textarea name="reason" required minLength={10} maxLength={2000} rows={3} />
            </Field>
          </ApiForm>
        </Panel>
        <Panel title="Requests" bodyless>
          <DataTable
            columns={['Person', 'Requested by', 'Reason', 'Status', 'Decision']}
            rows={data.requests.map((r) => [
              r.user?.email ?? '—',
              <span key="b">
                {r.requestedBy?.email}
                <br />
                <small>{dateTime(r.createdAt)}</small>
              </span>,
              <span key="r" style={{ overflowWrap: 'anywhere' }}>
                {r.reason}
              </span>,
              <StatusPill key="s" tone={TONE[r.status] ?? 'slate'}>
                {r.status.toLowerCase()}
              </StatusPill>,
              r.canDecide ? (
                <ApiForm key="d" path={`/admin/super-admins/requests/${r.id}/decision`} submitLabel="Decide" successMessage="Decision recorded." revalidate={['/admin/super-admin']}>
                  <Select name="decision" aria-label="Decision" defaultValue="REJECT">
                    <option value="APPROVE">Approve</option>
                    <option value="REJECT">Reject</option>
                  </Select>
                  <Input name="note" placeholder="Decision note" aria-label="Decision note" required minLength={5} />
                </ApiForm>
              ) : r.status === 'PENDING' ? (
                <small key="d">Waiting for another Super Admin · expires {dateTime(r.expiresAt)}</small>
              ) : (
                <span key="d">
                  {r.decisionNote ?? '—'}
                  {r.decidedBy && (
                    <>
                      <br />
                      <small>
                        {r.decidedBy.email} · {r.decidedAt ? dateTime(r.decidedAt) : ''}
                      </small>
                    </>
                  )}
                </span>
              ),
            ])}
            empty={
              <span>
                <ShieldCheck size={14} /> No requests yet.
              </span>
            }
          />
        </Panel>
      </div>
    </>
  );
}
