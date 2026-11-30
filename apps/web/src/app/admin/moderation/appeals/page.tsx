import Link from 'next/link';
import { CheckCircle2, Clock3, Gavel, XCircle } from 'lucide-react';
import { Input, Select } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';
import { loadAdminMe } from '@/lib/auth-sessions';

export const metadata = { title: 'Moderation Appeals' };

type Appeal = {
  id: string;
  status: 'OPEN' | 'UPHELD' | 'OVERTURNED';
  message: string;
  createdAt: string;
  decidedAt: string | null;
  decisionNote: string | null;
  user: { id: string; email: string; displayName: string | null } | null;
  decidedBy: { email: string } | null;
  restrictedBy: { id: string; email: string } | null;
  restriction: { id: string; scope: string; action: string; reason: string; createdById: string };
};

const TONE = { OPEN: 'amber', UPHELD: 'slate', OVERTURNED: 'green' } as const;

/**
 * Moderation appeals (V12 Support & Disputes; AT-011). An appeal is decided
 * by an administrator other than the one who imposed the restriction;
 * overturning restores access and keeps the history.
 */
export default async function AppealsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab = 'OPEN' } = await searchParams;
  const [data, me] = await Promise.all([adminGet<Appeal[]>('/admin/moderation/appeals'), loadAdminMe()]);
  const list = data ?? [];
  const rows = tab === 'all' ? list : list.filter((a) => a.status === tab);
  const n = (s: string) => (data ? list.filter((a) => a.status === s).length : undefined);
  return (
    <AdminList
      section="Support & Disputes"
      title="Moderation Appeals"
      description="Customers' appeals against suspensions and bans, reviewed independently."
      metrics={[
        { label: 'Open', icon: <Clock3 size={24} />, tone: 'amber', value: n('OPEN') },
        { label: 'Overturned', icon: <CheckCircle2 size={24} />, tone: 'green', value: n('OVERTURNED') },
        { label: 'Upheld', icon: <XCircle size={24} />, tone: 'slate', value: n('UPHELD') },
      ]}
      tabs={[
        { key: 'OPEN', label: 'Open' },
        { key: 'OVERTURNED', label: 'Overturned' },
        { key: 'UPHELD', label: 'Upheld' },
        { key: 'all', label: 'All' },
      ]}
      activeTab={tab}
      basePath="/admin/moderation/appeals"
      search="Search appeals..."
      columns={['Customer', 'Restriction', 'Appeal', 'Submitted', 'Status', 'Decision']}
      rows={rows.map((a) => {
        const own = me?.userId === a.restriction.createdById;
        return [
          a.user ? (
            <Link key="u" href={`/admin/customers/${a.user.id}`}>
              <b>{a.user.displayName || a.user.email}</b>
              <br />
              <small>{a.user.email}</small>
            </Link>
          ) : (
            '—'
          ),
          <span key="r">
            {a.restriction.scope === 'SYSTEM' ? 'System' : 'Marketplace'} {a.restriction.action.toLowerCase()}
            <br />
            <small>
              {a.restriction.reason} · by {a.restrictedBy?.email ?? '—'}
            </small>
          </span>,
          <span key="m" style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
            {a.message}
          </span>,
          dateTime(a.createdAt),
          <StatusPill key="s" tone={TONE[a.status]}>
            {a.status === 'OPEN' ? 'Open' : a.status === 'UPHELD' ? 'Upheld' : 'Overturned'}
          </StatusPill>,
          a.status !== 'OPEN' ? (
            <span key="d">
              {a.decisionNote}
              <br />
              <small>
                {a.decidedBy?.email} · {a.decidedAt ? dateTime(a.decidedAt) : ''}
              </small>
            </span>
          ) : own ? (
            <small key="d">You imposed this restriction; another administrator must decide.</small>
          ) : (
            <ApiForm key="d" path={`/admin/moderation/appeals/${a.id}/decision`} submitLabel="Decide" successMessage="Decision recorded." revalidate={['/admin/moderation/appeals']}>
              <Select name="decision" aria-label="Decision" defaultValue="UPHELD">
                <option value="UPHELD">Uphold restriction</option>
                <option value="OVERTURNED">Overturn and restore access</option>
              </Select>
              <Input name="note" placeholder="Decision note (sent to the customer)" aria-label="Decision note" required minLength={5} />
            </ApiForm>
          ),
        ];
      })}
      empty={{ icon: <Gavel size={30} />, title: data ? 'No appeals here' : 'Appeals could not be loaded', text: data ? 'Customers appeal from Account → Restrictions.' : 'You may not have permission, or the service is unavailable.' }}
    />
  );
}
