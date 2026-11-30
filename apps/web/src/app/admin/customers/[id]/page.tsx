import Link from 'next/link';
import { notFound } from 'next/navigation';
import { DataTable, Grid, KeyValue, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { ModerationForm } from '@/components/admin/governance/ModerationForm';
import { adminGet, dateTime } from '@/lib/admin-data';
import { formatMoney } from '@/lib/format';

export const metadata = { title: 'Customer 360° Profile' };

type Money = { currency: string; amountMinor: string };
type Profile = {
  asOf: string;
  identity: { id: string; email: string; displayName: string | null; status: string; deleted: boolean; createdAt: string; adminRoles: { key: string; name: string }[] };
  workspaces: { source: string; items: { id: string; name: string; organization: { name: string }; membership: string; joinedAt: string; roles: string[]; subscription: { status: string; currentPeriodEnd: string; cancelAtPeriodEnd: boolean; plan: { code: string; name: string } } | null; creditBalance: string | null }[] };
  billing: { source: string; recentInvoices: { id: string; status: string; currency: string; totalMinor: string; issuedAt: string | null; createdAt: string }[]; paidInvoices: Money[]; creditPurchases: { count: number; collected: Money[] } };
  marketplace: {
    source: string;
    seller: { displayName: string; status: string; identityStatus: string; businessStatus: string; payoutStatus: string; payoutsEnabled: boolean; stripeAccountConnected: boolean; createdAt: string } | null;
    purchases: { count: number; spent: Money[] };
    sales: { count: number; gross: Money[] };
    sellerBalance: { total: Money[]; available: Money[] };
    payouts: { id: string; status: string; currency: string; amountMinor: string; createdAt: string; paidAt: string | null }[];
    cases: { id: string; kind: string; status: string; role: string; createdAt: string }[];
  };
  moderation: { source: string; systemRestricted: boolean; marketplaceRestricted: boolean; history: { id: string; scope: string; action: string; state: string; severity: string; reason: string; caseId: string | null; expiresAt: string | null; createdAt: string; liftedAt: string | null; liftReason: string | null; blocking: boolean; appeals: { id: string; status: string }[] }[] };
  support: { source: string; tickets: { id: string; subject: string; category: string; status: string; updatedAt: string }[] };
  activity: { source: string; events: { id: string; eventType: string; targetType: string; createdAt: string; reason: string | null }[] };
};

const money = (list: Money[]) => (list.length ? list.map((m) => formatMoney(m.amountMinor, m.currency)).join(' · ') : '—');
const Source = ({ text }: { text: string }) => <small style={{ color: 'var(--muted, #65738c)' }}>Source: {text}</small>;

/**
 * Customer 360° profile (V12; AT-008): identity, workspaces and plans,
 * billing, credits, marketplace buyer/seller standing, restrictions, support
 * and recent activity, each read from its authoritative table with the
 * source named. Money is shown per currency and never summed across
 * currencies. Opening this page is recorded in the audit log.
 */
export default async function Customer360Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const p = await adminGet<Profile>(`/admin/customers/${id}/360`);
  if (!p) {
    return (
      <>
        <AdminHeader section="Customer & Marketplace Users" title="Customer 360° Profile" description="The profile could not be loaded." parent={{ label: 'All Registered Customers', href: '/admin/users' }} />
        <Notice tone="amber" title="Not available">
          The customer was not found, you do not have permission, or a source is unavailable. No partial data is shown.
        </Notice>
      </>
    );
  }
  const m = p.marketplace;
  return (
    <>
      <AdminHeader
        section="Customer & Marketplace Users"
        title={p.identity.displayName || p.identity.email}
        page="Customer 360° Profile"
        description={`${p.identity.email} · customer since ${dateTime(p.identity.createdAt)} · as of ${dateTime(p.asOf)}`}
        parent={{ label: 'All Registered Customers', href: '/admin/users' }}
      />
      <div style={{ display: 'grid', gap: 16 }}>
        {(p.moderation.systemRestricted || p.moderation.marketplaceRestricted) && (
          <Notice tone="amber" title={p.moderation.systemRestricted ? 'Account access is blocked (system restriction).' : 'Marketplace access is blocked.'}>
            See the restriction history below. Restoring is recorded in the audit log.
          </Notice>
        )}
        <Grid cols={4}>
          <Panel title="Identity">
            <KeyValue label="Status" value={<StatusPill tone={p.identity.status === 'ACTIVE' ? 'green' : 'red'}>{p.identity.status.toLowerCase()}</StatusPill>} />
            <KeyValue label="User ID" value={<code style={{ fontSize: 12, overflowWrap: 'anywhere' }}>{p.identity.id}</code>} />
            <KeyValue label="Administrator roles" value={p.identity.adminRoles.length ? p.identity.adminRoles.map((r) => r.name).join(', ') : 'None (customer only)'} />
          </Panel>
          <Panel title="Billing">
            <KeyValue label="Paid invoices (recent)" value={money(p.billing.paidInvoices)} />
            <KeyValue label="Credit purchases" value={`${p.billing.creditPurchases.count} · ${money(p.billing.creditPurchases.collected)}`} />
            <Source text={p.billing.source} />
          </Panel>
          <Panel title="Marketplace buyer">
            <KeyValue label="Paid purchases" value={m.purchases.count} />
            <KeyValue label="Spent (net of refunds)" value={money(m.purchases.spent)} />
          </Panel>
          <Panel title="Marketplace seller">
            {m.seller ? (
              <>
                <KeyValue label="Seller status" value={m.seller.status.toLowerCase().replace(/_/g, ' ')} />
                <KeyValue label="Checks" value={`identity ${m.seller.identityStatus.toLowerCase()}, business ${m.seller.businessStatus.toLowerCase()}, payout ${m.seller.payoutStatus.toLowerCase()}`} />
                <KeyValue label="Stripe Connect" value={m.seller.stripeAccountConnected ? (m.seller.payoutsEnabled ? 'Connected, payouts enabled' : 'Connected, payouts not enabled') : 'Not connected'} />
                <KeyValue label="Sales" value={`${m.sales.count} · gross ${money(m.sales.gross)}`} />
                <KeyValue label="Seller balance (available / total)" value={`${money(m.sellerBalance.available)} / ${money(m.sellerBalance.total)}`} />
              </>
            ) : (
              <p>Not a seller.</p>
            )}
            <Source text={m.source} />
          </Panel>
        </Grid>

        <Panel title="Workspaces, plans and credits" bodyless>
          <DataTable
            columns={['Workspace', 'Organization', 'Membership', 'Roles', 'Plan', 'Subscription', 'Credit balance']}
            rows={p.workspaces.items.map((w) => [
              <b key="n">{w.name}</b>,
              w.organization.name,
              w.membership.toLowerCase(),
              w.roles.join(', ') || '—',
              w.subscription?.plan.name ?? 'Free',
              w.subscription ? `${w.subscription.status.toLowerCase()}${w.subscription.cancelAtPeriodEnd ? ' (cancels at period end)' : ''} · renews ${dateTime(w.subscription.currentPeriodEnd)}` : '—',
              w.creditBalance ?? '—',
            ])}
            empty="No workspaces."
          />
        </Panel>

        <Panel title="Warnings & restrictions" description="System restrictions block the whole account; marketplace restrictions block marketplace activity only." bodyless>
          <DataTable
            columns={['Recorded', 'Scope', 'Action', 'Reason', 'Until', 'Status']}
            rows={p.moderation.history.map((r) => [
              dateTime(r.createdAt),
              r.scope === 'SYSTEM' ? 'System' : 'Marketplace',
              `${r.action.toLowerCase()} · ${r.severity.toLowerCase()}`,
              <span key="r" style={{ overflowWrap: 'anywhere' }}>
                {r.reason}
                {r.caseId ? ` · ${r.caseId}` : ''}
              </span>,
              r.expiresAt ? dateTime(r.expiresAt) : r.action === 'BAN' ? 'Indefinite' : '—',
              <span key="s">
                <StatusPill tone={r.blocking ? 'red' : r.state === 'ACTIVE' ? 'amber' : 'slate'}>{r.blocking ? 'Blocking' : r.state.toLowerCase()}</StatusPill>
                {r.appeals.some((a) => a.status === 'OPEN') && (
                  <>
                    {' '}
                    <Link href="/admin/moderation/appeals">appeal open</Link>
                  </>
                )}
                {r.liftReason && (
                  <>
                    <br />
                    <small>{r.liftReason}</small>
                  </>
                )}
              </span>,
            ])}
            empty="No warnings or restrictions."
          />
        </Panel>

        {!p.identity.deleted && (
          <Panel title="Take moderation action" description="Suspensions and bans need a recent sign-in with two-factor authentication. Restore from Customer Warnings & Restrictions.">
            <ModerationForm userId={p.identity.id} email={p.identity.email} />
          </Panel>
        )}

        <Grid cols={2}>
          <Panel title="Recent invoices" bodyless>
            <DataTable columns={['Date', 'Status', 'Total']} rows={p.billing.recentInvoices.map((i) => [dateTime(i.issuedAt ?? i.createdAt), i.status.toLowerCase(), formatMoney(i.totalMinor, i.currency)])} empty="No invoices." />
          </Panel>
          <Panel title="Vendor payouts" bodyless>
            <DataTable columns={['Requested', 'Status', 'Amount', 'Paid']} rows={m.payouts.map((x) => [dateTime(x.createdAt), x.status.toLowerCase(), formatMoney(x.amountMinor, x.currency), x.paidAt ? dateTime(x.paidAt) : '—'])} empty="No payouts." />
          </Panel>
          <Panel title="Refunds, issues & disputes" bodyless>
            <DataTable columns={['Opened', 'Kind', 'As', 'Status']} rows={m.cases.map((c) => [dateTime(c.createdAt), c.kind.toLowerCase(), c.role, c.status.toLowerCase().replace(/_/g, ' ')])} empty="No marketplace cases." />
          </Panel>
          <Panel title="Support tickets" bodyless>
            <DataTable
              columns={['Updated', 'Subject', 'Status']}
              rows={p.support.tickets.map((t) => [dateTime(t.updatedAt), <Link key="t" href={`/admin/support/${t.id}`}>{t.subject}</Link>, t.status.toLowerCase().replace(/_/g, ' ')])}
              empty="No support tickets."
            />
          </Panel>
        </Grid>

        <Panel title="Recent activity" description="Latest audit events where this person acted or was the target." bodyless>
          <DataTable columns={['When', 'Event', 'Target', 'Reason']} rows={p.activity.events.map((e) => [dateTime(e.createdAt), <code key="e">{e.eventType}</code>, e.targetType, e.reason ?? '—'])} empty="No activity." />
        </Panel>
      </div>
    </>
  );
}
