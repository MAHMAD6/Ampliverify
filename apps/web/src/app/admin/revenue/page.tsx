import Link from 'next/link';
import { Banknote, Coins, Landmark, Receipt, Repeat, Store } from 'lucide-react';
import { Grid, KeyValue, Notice, Panel } from '@/components/ui';
import { AdminList } from '@/components/admin/AdminList';
import { adminGet } from '@/lib/admin-data';
import { MoneyList, moneyText, PeriodForm, periodQuery, type Money, type Period } from '@/lib/finance';

export const metadata = { title: 'Revenue Overview' };

type Overview = {
  period: Period;
  asOf: string;
  subscription: { collected: Money[]; invoices: number };
  creditSales: { collected: Money[]; refunded: Money[]; purchases: number; creditsSold: number };
  marketplace: { orders: number; gmv: Money[]; refunded: Money[]; netGmv: Money[]; taxCollected: Money[]; commissionGross: Money[]; commissionNet: Money[]; sellerShareNet: Money[] };
  payoutsPaid: Money[];
  companyRevenue: Money[];
  liabilities: { sellerBalances: Money[]; pendingHold: Money[]; payoutsInFlight: Money[]; payoutsInFlightCount: number };
  creditUnits: { outstanding: string; grantedBySource: { source: string; amount: string }[] };
  recurring: { mrr: Money[]; arr: Money[]; activeSubscriptions: number };
};

/**
 * Revenue Overview (V12 Revenue & Financial Management). Company revenue
 * (subscriptions + credit sales + net platform commission) is reported apart
 * from marketplace GMV, sales tax collected and money owed to sellers, per
 * currency in exact minor units (Master guide §4; AT-047 – AT-049).
 */
export default async function RevenueOverviewPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  const o = await adminGet<Overview>(`/admin/finance/overview${periodQuery(from, to)}`);
  const q = periodQuery(from, to);
  return (
    <AdminList
      section="Revenue & Financial Management"
      title="Revenue Overview"
      description="Company revenue by stream, kept separate from marketplace GMV, sales tax and seller liabilities."
      about={{ title: 'How revenue is counted', text: 'Paid subscription invoices, successful credit purchases (less refunds) and the platform commission kept after refunds. Marketplace GMV and sales tax pass through to sellers and tax authorities and are not company revenue.' }}
      metrics={[
        { label: 'Company revenue', icon: <Banknote size={24} />, tone: 'green', value: o ? moneyText(o.companyRevenue) : undefined },
        { label: 'MRR', icon: <Repeat size={24} />, tone: 'blue', value: o ? moneyText(o.recurring.mrr) : undefined, note: o ? `${o.recurring.activeSubscriptions} active subscriptions` : undefined },
        { label: 'Marketplace GMV (net of refunds)', icon: <Store size={24} />, tone: 'purple', value: o ? moneyText(o.marketplace.netGmv) : undefined, note: 'Not company revenue' },
        { label: 'Owed to sellers', icon: <Landmark size={24} />, tone: 'amber', value: o ? moneyText(o.liabilities.sellerBalances) : undefined, note: 'Liability, as of now' },
      ]}
      basePath="/admin/revenue"
      search="Revenue streams"
      columns={['Stream', 'Amount', 'Basis', '']}
      rows={
        o
          ? [
              ['Subscription revenue', <MoneyList key="a" value={o.subscription.collected} />, `${o.subscription.invoices} paid invoices`, <Link key="l" href={`/admin/revenue/subscriptions${q}`}>Details</Link>],
              ['Credit sales', <MoneyList key="a" value={o.creditSales.collected} />, `${o.creditSales.purchases} purchases · ${o.creditSales.creditsSold.toLocaleString('en-US')} credits${o.creditSales.refunded.length ? ` · refunded ${moneyText(o.creditSales.refunded)}` : ''}`, <Link key="l" href={`/admin/revenue/credits${q}`}>Details</Link>],
              ['Platform commission (net of refunds)', <MoneyList key="a" value={o.marketplace.commissionNet} />, `Gross ${moneyText(o.marketplace.commissionGross)} on ${o.marketplace.orders} orders`, <Link key="l" href={`/admin/revenue/commission${q}`}>Details</Link>],
              [<b key="t">Company revenue</b>, <b key="a"><MoneyList value={o.companyRevenue} /></b>, 'Sum of the three streams, per currency', ''],
            ]
          : []
      }
      empty={{ icon: <Receipt size={40} />, title: 'Revenue unavailable', text: 'Your account cannot read billing data (billing.read), or the API is unavailable.' }}
      footnote="Amounts are exact integer minor units from AmpliVerify's own records, shown per currency and never converted or added across currencies. Use Unified Reconciliation Center to compare them with Stripe."
    >
      <PeriodForm from={from} to={to} label={o?.period.label} />
      {o && (
        <Grid cols={3} style={{ marginBottom: 16 }}>
          <Panel title="Marketplace (pass-through)" description="Buyer payments handled for sellers.">
            <KeyValue label="GMV" value={<MoneyList value={o.marketplace.gmv} />} />
            <KeyValue label="Refunded" value={<MoneyList value={o.marketplace.refunded} />} />
            <KeyValue label="Sales tax collected" value={<MoneyList value={o.marketplace.taxCollected} />} />
            <KeyValue label="Seller share (net)" value={<MoneyList value={o.marketplace.sellerShareNet} />} />
            <Link href={`/admin/revenue/marketplace${q}`}>Marketplace revenue & GMV</Link>
          </Panel>
          <Panel title="Seller liabilities (now)" description="Money AmpliVerify holds for sellers.">
            <KeyValue label="Balances owed" value={<MoneyList value={o.liabilities.sellerBalances} />} />
            <KeyValue label="Still in hold period" value={<MoneyList value={o.liabilities.pendingHold} />} />
            <KeyValue label="Payouts in progress" value={<>{moneyText(o.liabilities.payoutsInFlight)} ({o.liabilities.payoutsInFlightCount})</>} />
            <KeyValue label="Paid out in period" value={<MoneyList value={o.payoutsPaid} />} />
            <Link href="/admin/revenue/liabilities">Vendor earnings & liabilities</Link>
          </Panel>
          <Panel title="Credits (units, not money)" description="Outstanding service credits across all wallets.">
            <KeyValue label="Outstanding credits" value={Number(o.creditUnits.outstanding).toLocaleString('en-US')} />
            {o.creditUnits.grantedBySource.map((g) => (
              <KeyValue key={g.source} label={`Unexpired lots · ${g.source.toLowerCase()}`} value={Number(g.amount).toLocaleString('en-US')} />
            ))}
            <KeyValue label="ARR" value={<MoneyList value={o.recurring.arr} />} />
            <Link href={`/admin/revenue/credits${q}`}>Credit sales & usage</Link>
          </Panel>
        </Grid>
      )}
      {o && !o.companyRevenue.length && <Notice tone="neutral">No revenue was recorded in this period.</Notice>}
    </AdminList>
  );
}
