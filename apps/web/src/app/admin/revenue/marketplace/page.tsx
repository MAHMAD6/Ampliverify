import { Percent, Receipt, RotateCcw, Store } from 'lucide-react';
import { DataTable, Panel } from '@/components/ui';
import { AdminList } from '@/components/admin/AdminList';
import { adminGet } from '@/lib/admin-data';
import { money, MoneyList, moneyText, PeriodForm, periodQuery, type MarketplaceFinance } from '@/lib/finance';

export const metadata = { title: 'Marketplace Revenue & GMV' };

/** Marketplace Revenue & GMV (V12): GMV, refunds and sales tax pass through; only the net platform commission is company revenue. */
export default async function MarketplaceRevenuePage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  const d = await adminGet<MarketplaceFinance>(`/admin/finance/marketplace${periodQuery(from, to)}`);
  return (
    <AdminList
      section="Revenue & Financial Management"
      title="Marketplace Revenue & GMV"
      description="Gross merchandise value, refunds and sales tax for paid marketplace orders, with the platform commission kept."
      about={{ title: 'GMV is not revenue', text: 'GMV is what buyers paid for listings. Most of it belongs to sellers and sales tax belongs to tax authorities. Company revenue is only the platform commission, reduced in proportion to any refund.' }}
      metrics={[
        { label: 'GMV', icon: <Store size={24} />, tone: 'purple', value: d ? moneyText(d.gmv) : undefined, note: d ? `${d.orders} paid orders` : undefined },
        { label: 'Refunded', icon: <RotateCcw size={24} />, tone: 'red', value: d ? moneyText(d.refunded) : undefined },
        { label: 'Sales tax collected', icon: <Receipt size={24} />, tone: 'slate', value: d ? moneyText(d.taxCollected) : undefined, note: 'Owed to tax authorities' },
        { label: 'Net platform commission', icon: <Percent size={24} />, tone: 'green', value: d ? moneyText(d.commissionNet) : undefined, note: 'Company revenue' },
      ]}
      basePath="/admin/revenue/marketplace"
      search="Months"
      columns={['Month', 'Orders', 'Net GMV', 'Net commission']}
      rows={(d?.monthly ?? []).map((m) => [m.month, m.orders, money(m.netGmvMinor, m.currency), money(m.commissionNetMinor, m.currency)])}
      empty={{ icon: <Store size={40} />, title: d ? 'No paid marketplace orders in this period' : 'Marketplace revenue unavailable', text: d ? 'Orders appear here once buyers pay.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="Orders are counted by payment date. Net GMV = GMV − refunded item price. Net commission = commission × (price − refunded) ÷ price."
    >
      <PeriodForm from={from} to={to} label={d?.period.label} />
      {d && (
        <Panel title="By category">
          <DataTable
            columns={['Category', 'Orders', 'Net GMV', 'Net commission']}
            rows={d.byCategory.map((c) => [c.category, c.orders, money(c.netGmvMinor, c.currency), money(c.commissionNetMinor, c.currency)])}
            empty={<span style={{ color: 'var(--muted)' }}>No orders.</span>}
          />
          <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 10 }}>
            Seller share after refunds and commission: <MoneyList value={d.sellerShareNet} />
          </p>
        </Panel>
      )}
    </AdminList>
  );
}
