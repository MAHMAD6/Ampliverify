import { CalendarClock, Repeat, TrendingDown, UserPlus } from 'lucide-react';
import { DataTable, Grid, Panel } from '@/components/ui';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, INVOICE_TONE } from '@/lib/admin-data';
import { money, MoneyList, moneyText, PeriodForm, periodQuery, type Money, type Period } from '@/lib/finance';

export const metadata = { title: 'Subscription Revenue' };

type Data = {
  period: Period;
  mrr: Money[];
  arr: Money[];
  active: number;
  plans: { plan: string; name: string; subscriptions: number; mrr: Money[] }[];
  movement: { started: number; canceled: number; activeAtStart: number; churnRate: number | null };
  statusMix: { status: string; count: number }[];
  invoices: { status: keyof typeof INVOICE_TONE; currency: string; count: number; totalMinor: string }[];
};

/** Subscription Revenue (V12): MRR/ARR with annual plans normalized to monthly, plan mix, starts, cancellations and invoice outcomes. */
export default async function SubscriptionRevenuePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  const d = await adminGet<Data>(`/admin/finance/subscriptions${periodQuery(from, to)}`);
  return (
    <AdminList
      section="Revenue & Financial Management"
      title="Subscription Revenue"
      description="Recurring revenue from Starter, Growth and Agency plans, with annual plans counted monthly."
      metrics={[
        { label: 'MRR', icon: <Repeat size={24} />, tone: 'green', value: d ? moneyText(d.mrr) : undefined, note: d ? `${d.active} active or past-due subscriptions` : undefined },
        { label: 'ARR', icon: <CalendarClock size={24} />, tone: 'blue', value: d ? moneyText(d.arr) : undefined, note: 'MRR × 12' },
        { label: 'New in period', icon: <UserPlus size={24} />, tone: 'purple', value: d?.movement.started },
        { label: 'Canceled in period', icon: <TrendingDown size={24} />, tone: 'red', value: d?.movement.canceled, note: d?.movement.churnRate != null ? `${(d.movement.churnRate * 100).toFixed(1)}% of ${d.movement.activeAtStart} at period start` : undefined },
      ]}
      basePath="/admin/revenue/subscriptions"
      search="Plans"
      columns={['Plan', 'Subscriptions', 'MRR']}
      rows={(d?.plans ?? []).map((p) => [<b key="p">{p.name}</b>, p.subscriptions, <MoneyList key="m" value={p.mrr} />])}
      empty={{ icon: <Repeat size={40} />, title: d ? 'No active subscriptions' : 'Subscription revenue unavailable', text: d ? 'Plans appear here once customers subscribe.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="MRR counts ACTIVE and PAST_DUE subscriptions at their current price. Annual prices are divided by 12 (whole minor units). Trials are excluded."
    >
      <PeriodForm from={from} to={to} label={d?.period.label} />
      {d && (
        <Grid cols={2} style={{ marginBottom: 16 }}>
          <Panel title="Invoices created in period">
            <DataTable
              columns={['Status', 'Count', 'Total']}
              rows={d.invoices.map((i) => [<StatusPill key="s" tone={INVOICE_TONE[i.status] ?? 'slate'}>{i.status.toLowerCase()}</StatusPill>, i.count, money(i.totalMinor, i.currency)])}
              empty={<span style={{ color: 'var(--muted)' }}>No invoices in this period.</span>}
            />
          </Panel>
          <Panel title="Subscriptions by status (now)">
            <DataTable columns={['Status', 'Count']} rows={d.statusMix.map((s) => [s.status.toLowerCase().replace('_', ' '), s.count])} empty={<span style={{ color: 'var(--muted)' }}>No subscriptions.</span>} />
          </Panel>
        </Grid>
      )}
    </AdminList>
  );
}
