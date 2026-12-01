import Link from 'next/link';
import { DataTable, KeyValue, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { adminGet } from '@/lib/admin-data';
import { MoneyList, PeriodForm, periodQuery, type Money, type Period } from '@/lib/finance';
import { type Funnel, monthLabel, rate } from '@/lib/growth';

export const metadata = { title: 'Business Performance' };

type Overview = {
  period: Period;
  subscription: { collected: Money[]; invoices: number };
  creditSales: { collected: Money[]; purchases: number };
  marketplace: { orders: number; netGmv: Money[]; commissionNet: Money[] };
  companyRevenue: Money[];
  recurring: { mrr: Money[]; arr: Money[]; activeSubscriptions: number };
};

/**
 * Business Performance (V12 Command Center): revenue for the chosen period
 * next to the acquisition funnel. Money is per currency, never converted or
 * summed across currencies; details live under Revenue & Financials.
 */
export default async function BusinessPerformancePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  const [o, f] = await Promise.all([adminGet<Overview>(`/admin/finance/overview${periodQuery(from, to)}`), adminGet<Funnel>('/admin/growth/funnel?months=6')]);
  return (
    <>
      <AdminHeader section="Command Center" title="Business Performance" description="Revenue, recurring revenue and customer acquisition in one place." />
      <PeriodForm from={from} to={to} label={o?.period.label} />
      <div style={{ display: 'grid', gap: 16 }}>
        {!o ? (
          <Notice tone="amber" title="Revenue unavailable">
            Your account cannot read financial data, or the API is unavailable.
          </Notice>
        ) : (
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))' }}>
            <Panel title="Revenue" description={o.period.label} actions={<Link href={`/admin/revenue${periodQuery(from, to)}`}>Details →</Link>} flushHead>
              <KeyValue label="Company revenue" value={<MoneyList value={o.companyRevenue} empty="None" />} />
              <KeyValue label={`Subscriptions (${o.subscription.invoices} invoices)`} value={<MoneyList value={o.subscription.collected} empty="None" />} />
              <KeyValue label={`Credit sales (${o.creditSales.purchases})`} value={<MoneyList value={o.creditSales.collected} empty="None" />} />
              <KeyValue label="Marketplace commission (net)" value={<MoneyList value={o.marketplace.commissionNet} empty="None" />} />
            </Panel>
            <Panel title="Recurring" description="Current active subscriptions" actions={<Link href="/admin/revenue/subscriptions">Details →</Link>} flushHead>
              <KeyValue label="Active subscriptions" value={o.recurring.activeSubscriptions} />
              <KeyValue label="MRR" value={<MoneyList value={o.recurring.mrr} empty="None" />} />
              <KeyValue label="ARR" value={<MoneyList value={o.recurring.arr} empty="None" />} />
            </Panel>
            <Panel title="Marketplace" description={o.period.label} actions={<Link href="/admin/revenue/marketplace">Details →</Link>} flushHead>
              <KeyValue label="Orders" value={o.marketplace.orders} />
              <KeyValue label="Net GMV" value={<MoneyList value={o.marketplace.netGmv} empty="None" />} />
            </Panel>
          </div>
        )}
        {!f ? (
          <Notice tone="amber" title="Acquisition funnel unavailable">
            Your account cannot read growth data, or the API is unavailable.
          </Notice>
        ) : (
          <Panel title="Acquisition, last 6 months" description="Sign-ups, activation (first project) and first payment, by UTC month." actions={<Link href="/admin/growth/conversion">Details →</Link>}>
            <DataTable
              columns={['Month', 'Sign-ups', 'Activated', 'First paid', 'Sign-up → paid', 'Referred']}
              rows={[
                ...f.months.map((m) => [monthLabel(m.month), m.signups, m.activated, m.firstPaid, rate(m.firstPaid, m.signups), m.referred]),
                [<b key="t">Total</b>, f.totals.signups, f.totals.activated, f.totals.firstPaid, rate(f.totals.firstPaid, f.totals.signups), f.totals.referred],
              ]}
            />
          </Panel>
        )}
      </div>
    </>
  );
}
