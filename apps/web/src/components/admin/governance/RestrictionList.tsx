import Link from 'next/link';
import { Ban, Clock3, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react';
import { Input } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';

export type Restriction = {
  id: string;
  userId: string;
  scope: 'SYSTEM' | 'MARKETPLACE';
  action: 'WARN' | 'SUSPEND' | 'BAN';
  state: 'ACTIVE' | 'LIFTED' | 'EXPIRED';
  severity: string;
  reason: string;
  caseId: string | null;
  expiresAt: string | null;
  createdAt: string;
  liftedAt: string | null;
  liftReason: string | null;
  blocking: boolean;
  user: { id: string; email: string; displayName: string | null } | null;
  createdBy: { email: string } | null;
  liftedBy: { email: string } | null;
  latestAppeal: { id: string; status: string } | null;
};

const ACTION = { WARN: 'Warning', SUSPEND: 'Suspension', BAN: 'Ban' } as const;
const ACTION_TONE = { WARN: 'amber', SUSPEND: 'red', BAN: 'red' } as const;
const STATE_TONE = { ACTIVE: 'blue', LIFTED: 'green', EXPIRED: 'slate' } as const;

const TABS = {
  active: (r: Restriction) => r.state === 'ACTIVE',
  warnings: (r: Restriction) => r.action === 'WARN',
  blocking: (r: Restriction) => r.blocking,
  system: (r: Restriction) => r.scope === 'SYSTEM',
  marketplace: (r: Restriction) => r.scope === 'MARKETPLACE',
  history: (r: Restriction) => r.state !== 'ACTIVE',
  all: () => true,
} as const;

/**
 * Customer warnings and restrictions (V12 "Customer & Marketplace Users").
 * Records come from `user_restrictions`; enforcement happens in the API on
 * every request. Restoring needs a reason and is audited.
 */
export async function RestrictionList({ title, description, basePath, tab, q, onlyBlocking }: { title: string; description: string; basePath: string; tab: string; q?: string; onlyBlocking?: boolean }) {
  const data = await adminGet<Restriction[]>(`/admin/moderation/restrictions${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  const list = (data ?? []).filter((r) => (onlyBlocking ? r.blocking : true));
  const filter = TABS[tab as keyof typeof TABS] ?? TABS.active;
  const rows = list.filter(filter);
  const count = (f: (r: Restriction) => boolean) => (data ? list.filter(f).length : undefined);
  return (
    <AdminList
      section="Customer & Marketplace Users"
      title={title}
      description={description}
      about={{ title: 'Two separate domains', text: 'System restrictions block the whole account and sign the person out. Marketplace restrictions block listing, buying, offers, messages and payouts only; SEO tools and past purchases stay available. Nothing is deleted: restoring keeps the history.' }}
      metrics={[
        { label: 'Active restrictions', icon: <ShieldAlert size={24} />, tone: 'blue', value: count(TABS.active) },
        { label: 'Blocking access now', icon: <Ban size={24} />, tone: 'red', value: count(TABS.blocking) },
        { label: 'Warnings', icon: <TriangleAlert size={24} />, tone: 'amber', value: count(TABS.warnings) },
        { label: 'Open appeals', icon: <Clock3 size={24} />, tone: 'purple', value: data ? list.filter((r) => r.latestAppeal?.status === 'OPEN').length : undefined },
        { label: 'Restored or expired', icon: <ShieldCheck size={24} />, tone: 'green', value: count(TABS.history) },
      ]}
      tabs={
        onlyBlocking
          ? [
              { key: 'all', label: 'All blocking' },
              { key: 'system', label: 'System' },
              { key: 'marketplace', label: 'Marketplace' },
            ]
          : [
              { key: 'active', label: 'Active' },
              { key: 'warnings', label: 'Warnings' },
              { key: 'system', label: 'System scope' },
              { key: 'marketplace', label: 'Marketplace scope' },
              { key: 'history', label: 'Restored / expired' },
              { key: 'all', label: 'All' },
            ]
      }
      activeTab={tab}
      basePath={basePath}
      search="Search by customer email or name..."
      liveFilters={{ q }}
      columns={['Customer', 'Scope', 'Action', 'Reason', 'Until', 'Recorded by', 'Status', 'Restore']}
      rows={rows.map((r) => [
        r.user ? (
          <Link key="u" href={`/admin/customers/${r.user.id}`}>
            <b>{r.user.displayName || r.user.email}</b>
            <br />
            <small>{r.user.email}</small>
          </Link>
        ) : (
          '—'
        ),
        r.scope === 'SYSTEM' ? 'System' : 'Marketplace',
        <StatusPill key="a" tone={ACTION_TONE[r.action]}>
          {ACTION[r.action]} · {r.severity.toLowerCase()}
        </StatusPill>,
        <span key="r" style={{ overflowWrap: 'anywhere' }}>
          {r.reason}
          {r.caseId && <small> · {r.caseId}</small>}
        </span>,
        r.action === 'SUSPEND' && r.expiresAt ? dateTime(r.expiresAt) : r.action === 'BAN' ? 'Indefinite' : '—',
        <span key="b">
          {r.createdBy?.email ?? '—'}
          <br />
          <small>{dateTime(r.createdAt)}</small>
        </span>,
        <span key="s">
          <StatusPill tone={STATE_TONE[r.state]}>{r.state === 'ACTIVE' ? (r.blocking ? 'Blocking' : 'Active') : r.state === 'LIFTED' ? 'Restored' : 'Expired'}</StatusPill>
          {r.latestAppeal?.status === 'OPEN' && (
            <>
              {' '}
              <Link href="/admin/moderation/appeals">
                <StatusPill tone="amber">Appeal open</StatusPill>
              </Link>
            </>
          )}
          {r.liftReason && (
            <>
              <br />
              <small>
                {r.liftedBy?.email}: {r.liftReason}
              </small>
            </>
          )}
        </span>,
        r.state === 'ACTIVE' ? (
          <ApiForm key="l" path={`/admin/moderation/restrictions/${r.id}/lift`} submitLabel="Restore" submitVariant="outline" successMessage="Restored." revalidate={[basePath]}>
            <Input name="reason" placeholder="Reason (required)" aria-label="Reason for restoring" required minLength={5} />
          </ApiForm>
        ) : (
          '—'
        ),
      ])}
      empty={{ icon: <ShieldCheck size={30} />, title: data ? 'No restrictions here' : 'Restrictions could not be loaded', text: data ? 'Warnings, suspensions and bans are recorded from a customer profile (Customer 360°).' : 'You may not have permission, or the service is unavailable.' }}
    />
  );
}
