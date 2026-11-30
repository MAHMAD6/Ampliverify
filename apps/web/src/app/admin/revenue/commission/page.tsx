import { Percent, RotateCcw, Store } from 'lucide-react';
import { DataTable, Notice, Panel } from '@/components/ui';
import { AdminList } from '@/components/admin/AdminList';
import { adminGet } from '@/lib/admin-data';
import { money, moneyText, PeriodForm, periodQuery, type MarketplaceFinance } from '@/lib/finance';

export const metadata = { title: 'Platform Commission Revenue' };

/** Platform Commission Revenue (V12): the commission recorded on each paid order, gross and after proportional refunds. */
export default async function CommissionRevenuePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  const d = await adminGet<MarketplaceFinance>(`/admin/finance/marketplace${periodQuery(from, to)}`);
  return (
    <AdminList
      section="Revenue & Financial Management"
      title="Platform Commission Revenue"
      description="Commission recorded on paid marketplace orders at the rate in force when each order was paid."
      metrics={[
        { label: 'Gross commission', icon: <Percent size={24} />, tone: 'blue', value: d ? moneyText(d.commissionGross) : undefined },
        { label: 'Net commission', icon: <Percent size={24} />, tone: 'green', value: d ? moneyText(d.commissionNet) : undefined, note: 'After proportional refunds' },
        { label: 'Orders', icon: <Store size={24} />, tone: 'purple', value: d?.orders },
        { label: 'Refunded GMV', icon: <RotateCcw size={24} />, tone: 'red', value: d ? moneyText(d.refunded) : undefined },
      ]}
      basePath="/admin/revenue/commission"
      search="Categories"
      columns={['Category', 'Orders', 'Net commission']}
      rows={(d?.byCategory ?? []).map((c) => [c.category, c.orders, money(c.commissionNetMinor, c.currency)])}
      empty={{ icon: <Percent size={40} />, title: d ? 'No commission in this period' : 'Commission revenue unavailable', text: d ? 'Commission is recorded when buyers pay.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="Commission rates are set in Marketplace Management → Commission & Payout Policy. Each order keeps the amount computed when it was paid; later policy changes never rewrite past orders."
    >
      <PeriodForm from={from} to={to} label={d?.period.label} />
      {d && (
        <Panel title="By month">
          <DataTable columns={['Month', 'Orders', 'Net commission']} rows={d.monthly.map((m) => [m.month, m.orders, money(m.commissionNetMinor, m.currency)])} empty={<span style={{ color: 'var(--muted)' }}>No orders.</span>} />
        </Panel>
      )}
      <Notice tone="amber" title="Commission policy pending approval">
        Category, product and vendor-specific commission rates are an open business decision in the V2 decision register. Until they are approved, the single marketplace rate in Marketplace Settings applies.
      </Notice>
    </AdminList>
  );
}
