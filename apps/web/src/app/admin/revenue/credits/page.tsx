import { Coins, Receipt, RotateCcw, ShoppingCart } from 'lucide-react';
import { DataTable, Grid, Panel } from '@/components/ui';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';
import { money, moneyText, PeriodForm, periodQuery, type Money, type Period } from '@/lib/finance';

export const metadata = { title: 'Credit Sales Revenue' };

type Data = {
  period: Period;
  collected: Money[];
  refunded: Money[];
  creditsSold: number;
  ledgerByReason: { reason: string; total: string }[];
  grantedBySource: { source: string; total: string }[];
  purchases: { id: string; status: string; credits: string; amountMinor: string; currency: string; createdAt: string; workspace: { id: string; name: string } }[];
};

const TONE: Record<string, 'green' | 'amber' | 'red' | 'slate'> = { SUCCEEDED: 'green', PENDING: 'amber', FAILED: 'red', REFUNDED: 'slate' };

/** Credit Sales Revenue (V12): money from credit packs, apart from credit units granted and consumed. */
export default async function CreditSalesPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  const d = await adminGet<Data>(`/admin/finance/credit-sales${periodQuery(from, to)}`);
  return (
    <AdminList
      section="Revenue & Financial Management"
      title="Credit Sales Revenue"
      description="Money collected from credit pack purchases. Credits granted and consumed are units, shown separately."
      metrics={[
        { label: 'Collected', icon: <Receipt size={24} />, tone: 'green', value: d ? moneyText(d.collected) : undefined },
        { label: 'Refunded', icon: <RotateCcw size={24} />, tone: 'red', value: d ? moneyText(d.refunded) : undefined },
        { label: 'Credits sold', icon: <Coins size={24} />, tone: 'blue', value: d?.creditsSold.toLocaleString('en-US') },
        { label: 'Purchases', icon: <ShoppingCart size={24} />, tone: 'purple', value: d?.purchases.length },
      ]}
      basePath="/admin/revenue/credits"
      search="Purchases"
      columns={['Workspace', 'Credits', 'Amount', 'Status', 'Date']}
      rows={(d?.purchases ?? []).map((p) => [
        <b key="w">{p.workspace.name}</b>,
        Number(p.credits).toLocaleString('en-US'),
        money(p.amountMinor, p.currency),
        <StatusPill key="s" tone={TONE[p.status] ?? 'slate'}>{p.status.toLowerCase()}</StatusPill>,
        dateTime(p.createdAt),
      ])}
      empty={{ icon: <Coins size={40} />, title: d ? 'No credit purchases in this period' : 'Credit sales unavailable', text: d ? 'Purchases appear here when customers buy credit packs.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="Purchased credits are non-refundable by baseline policy; refunds shown here were issued under dispute or legal obligations."
    >
      <PeriodForm from={from} to={to} label={d?.period.label} />
      {d && (
        <Grid cols={2} style={{ marginBottom: 16 }}>
          <Panel title="Credit ledger movement (units)" description="Net credits by ledger reason in the period.">
            <DataTable columns={['Reason', 'Credits']} rows={d.ledgerByReason.map((r) => [r.reason.toLowerCase().replace(/_/g, ' '), Number(r.total).toLocaleString('en-US')])} empty={<span style={{ color: 'var(--muted)' }}>No ledger entries.</span>} />
          </Panel>
          <Panel title="Credit lots granted (units)" description="By source; purchased, promotional and subscription credits stay traceable.">
            <DataTable columns={['Source', 'Credits']} rows={d.grantedBySource.map((g) => [g.source.toLowerCase(), Number(g.total).toLocaleString('en-US')])} empty={<span style={{ color: 'var(--muted)' }}>No lots granted.</span>} />
          </Panel>
        </Grid>
      )}
    </AdminList>
  );
}
