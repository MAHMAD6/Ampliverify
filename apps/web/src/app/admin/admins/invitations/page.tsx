import { DataTable, Notice, Panel } from '@/components/ui';
import { ActionButton } from '@/components/ui/actions';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { InviteAdminForm } from '@/components/admin/InviteAdminForm';
import { adminGet, loadRoles } from '@/lib/admin-data';

export const metadata = { title: 'Administrator Invitations' };

type Invitation = {
  id: string;
  email: string;
  status: 'PENDING' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED';
  note: string;
  expiresAt: string;
  createdAt: string;
  acceptedAt: string | null;
  role: { key: string; name: string } | null;
  invitedByEmail: string | null;
};

const TONE = { PENDING: 'amber', ACCEPTED: 'green', REVOKED: 'slate', EXPIRED: 'slate' } as const;
const day = (s: string | null) => (s ? new Date(s).toISOString().slice(0, 10) : '—');

/**
 * Administrator Invitations (V12 Administration & Access Control). The role is
 * granted only when the invitee signs in with the invited address and
 * accepts; Super Admin access is never granted this way.
 */
export default async function AdminInvitationsPage() {
  const [rows, roles] = await Promise.all([adminGet<Invitation[]>('/admin/admin-invitations'), loadRoles()]);
  const invitable = (roles ?? []).filter((r) => r.key !== 'SUPER_ADMIN' && r.key !== 'USER');
  return (
    <>
      <AdminHeader section="Administration & Access Control" title="Administrator Invitations" description="Invite people to the administration area. Links work once and expire after 7 days." />
      {!rows ? (
        <Notice tone="amber" title="Invitations unavailable">
          Your account cannot manage administrator access, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <Panel title="Invite an administrator" description="You can only invite to roles whose permissions you hold. Sending needs a recent two-factor check.">
            <InviteAdminForm roles={invitable.map((r) => ({ id: r.id, name: r.name }))} />
          </Panel>
          <Panel title="Invitations">
            <DataTable
              columns={['Email', 'Role', 'Status', 'Invited by', 'Sent', 'Expires / accepted', 'Reason', '']}
              empty="No invitations yet."
              rows={rows.map((r) => [
                r.email,
                r.role?.name ?? '—',
                <StatusPill key="s" tone={TONE[r.status]}>
                  {r.status.toLowerCase()}
                </StatusPill>,
                r.invitedByEmail ?? '—',
                day(r.createdAt),
                r.status === 'ACCEPTED' ? day(r.acceptedAt) : day(r.expiresAt),
                <small key="n">{r.note}</small>,
                r.status === 'PENDING' ? (
                  <ActionButton key="a" path={`/admin/admin-invitations/${r.id}/revoke`} confirm="Revoke this invitation? The link will stop working." revalidate={['/admin/admins/invitations']}>
                    Revoke
                  </ActionButton>
                ) : (
                  ''
                ),
              ])}
            />
          </Panel>
        </div>
      )}
    </>
  );
}
