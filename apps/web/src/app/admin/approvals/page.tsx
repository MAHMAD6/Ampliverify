import Link from 'next/link';
import { ClipboardCheck, Clock3, Lock, UserCheck } from 'lucide-react';
import { Grid, Panel } from '@/components/ui';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { formatMoney } from '@/lib/format';

export const metadata = { title: 'Unified Approval Center' };

type Item = { source: string; kind: string; id: string; title: string; subject: string | null; requestedBy: string | null; requestedAt: string; amount: { value: string; unit: string } | null; href: string; selfRequested: boolean };
type Inbox = { asOf: string; queues: { key: string; label: string; href: string; permitted: boolean; count: number | null; oldest: string | null }[]; items: Item[] };

const age = (iso: string, now: string) => {
  const h = Math.floor((new Date(now).getTime() - new Date(iso).getTime()) / 3_600_000);
  return h < 1 ? 'under 1 h' : h < 48 ? `${h} h` : `${Math.floor(h / 24)} d`;
};
const amount = (a: Item['amount']) => {
  if (!a) return '—';
  const m = /^([A-Z]{3}) minor units$/.exec(a.unit);
  return m ? formatMoney(a.value, m[1]) : `${Number(a.value).toLocaleString('en-US')} ${a.unit}`;
};

/**
 * Unified Approval Center (V12 Command Center). One inbox over every review
 * queue: credit adjustments, vendor payouts, seller verification, listing
 * review, refunds and disputes, moderation appeals. Each item opens its own
 * domain screen, which enforces independent review, recent MFA and audit;
 * this page never decides anything itself.
 */
export default async function ApprovalCenterPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const inbox = await adminGet<Inbox>('/admin/approvals');
  const items = (inbox?.items ?? []).filter((i) => (tab === 'all' || i.source === tab) && matchesQ(q, i.title, i.subject, i.requestedBy, i.kind));
  const permitted = inbox?.queues.filter((x) => x.permitted) ?? [];
  return (
    <AdminList
      section="Command Center"
      title="Unified Approval Center"
      description="Everything waiting for an administrator's decision, oldest first."
      about={{ title: 'Separation of duties', text: 'Requests you created are marked; an independent reviewer must decide them. Decisions are taken on each queue’s own screen, which checks permissions and recent MFA and records the audit trail.' }}
      metrics={[
        { label: 'Waiting for a decision', icon: <ClipboardCheck size={24} />, tone: 'blue', value: inbox ? inbox.items.length : undefined },
        { label: 'Oldest request', icon: <Clock3 size={24} />, tone: 'amber', value: inbox?.items[0] ? age(inbox.items[0].requestedAt, inbox.asOf) : inbox ? '—' : undefined },
        { label: 'Needs another reviewer', icon: <UserCheck size={24} />, tone: 'purple', value: inbox ? inbox.items.filter((i) => i.selfRequested).length : undefined },
        { label: 'Queues you cannot see', icon: <Lock size={24} />, tone: 'slate', value: inbox ? inbox.queues.filter((x) => !x.permitted).length : undefined },
      ]}
      tabs={[{ key: 'all', label: 'All queues' }, ...permitted.map((x) => ({ key: x.key, label: `${x.label} (${x.count ?? 0})` }))]}
      activeTab={tab}
      basePath="/admin/approvals"
      search="Search requests..."
      liveFilters={{ q }}
      columns={['Request', 'Type', 'Customer / subject', 'Amount', 'Waiting', 'Open']}
      rows={items.map((i) => [
        <span key="t" style={{ overflowWrap: 'anywhere' }}>
          <b>{i.title}</b>
          {i.selfRequested && (
            <>
              {' '}
              <StatusPill tone="amber">Another reviewer needed</StatusPill>
            </>
          )}
        </span>,
        i.kind,
        i.subject ?? '—',
        amount(i.amount),
        <span key="w">
          {age(i.requestedAt, inbox!.asOf)}
          <br />
          <small>{dateTime(i.requestedAt)}</small>
        </span>,
        <Link key="o" href={i.href}>
          Review
        </Link>,
      ])}
      empty={{ icon: <ClipboardCheck size={30} />, title: inbox ? 'Nothing is waiting' : 'The approval inbox could not be loaded', text: inbox ? 'New requests appear here as soon as they are submitted.' : 'You may not have permission, or the service is unavailable.' }}
    >
      {inbox && (
        <Grid cols={3}>
          {inbox.queues.map((x) => (
            <Panel key={x.key} title={x.label}>
              {x.permitted ? (
                <p style={{ margin: 0 }}>
                  <b>{x.count}</b> waiting{x.oldest ? ` · oldest ${age(x.oldest, inbox.asOf)}` : ''} · <Link href={x.href}>Open queue</Link>
                </p>
              ) : (
                <p style={{ margin: 0 }}>You do not have permission to review this queue.</p>
              )}
            </Panel>
          ))}
        </Grid>
      )}
    </AdminList>
  );
}
