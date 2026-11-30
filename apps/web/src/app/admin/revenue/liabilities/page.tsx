import Link from 'next/link';
import { Clock3, Landmark, Send, Wallet } from 'lucide-react';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, matchesQ } from '@/lib/admin-data';
import { money, moneyText, type Money } from '@/lib/finance';

export const metadata = { title: 'Vendor Earnings & Liabilities' };

type Row = { sellerId: string; seller: string | null; email: string | null; status: string | null; currency: string; balanceMinor: string; pendingMinor: string; availableMinor: string; inFlightMinor: string; negative: boolean; eligible: boolean; reasons: string[] };
type Data = { asOf: string; thresholdMinor: string; totals: { sellerBalances: Money[]; pendingHold: Money[]; payoutsInFlight: Money[]; payoutsInFlightCount: number }; sellers: Row[] };

const TABS: Record<string, (r: Row) => boolean> = {
  all: () => true,
  payable: (r) => r.eligible || BigInt(r.inFlightMinor) > 0n,
  held: (r) => BigInt(r.pendingMinor) > 0n,
  negative: (r) => r.negative,
};

/**
 * Vendor Earnings & Liabilities and Outstanding Payout Liabilities (V12):
 * what AmpliVerify owes each seller from the seller ledger, the part still in
 * the hold period, payouts in progress and $50 payout eligibility.
 */
export default async function LiabilitiesPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const d = await adminGet<Data>('/admin/finance/liabilities');
  const rows = (d?.sellers ?? []).filter((r) => (TABS[tab] ?? TABS.all)(r) && matchesQ(q, r.seller, r.email));
  return (
    <AdminList
      section="Revenue & Financial Management"
      title={tab === 'payable' ? 'Outstanding Payout Liabilities' : 'Vendor Earnings & Liabilities'}
      description="Seller balances from the append-only seller ledger: sales less platform fee and refunds, less payouts."
      metrics={[
        { label: 'Owed to sellers', icon: <Landmark size={24} />, tone: 'amber', value: d ? moneyText(d.totals.sellerBalances) : undefined },
        { label: 'In hold period', icon: <Clock3 size={24} />, tone: 'slate', value: d ? moneyText(d.totals.pendingHold) : undefined },
        { label: 'Payouts in progress', icon: <Send size={24} />, tone: 'blue', value: d ? moneyText(d.totals.payoutsInFlight) : undefined, note: d ? `${d.totals.payoutsInFlightCount} payouts` : undefined },
        { label: 'Eligible for payout', icon: <Wallet size={24} />, tone: 'green', value: d ? d.sellers.filter((s) => s.eligible).length : undefined, note: d ? `Minimum ${money(d.thresholdMinor, 'USD')}` : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All sellers' },
        { key: 'payable', label: 'Payable / in progress' },
        { key: 'held', label: 'In hold period' },
        { key: 'negative', label: 'Negative balances' },
      ]}
      activeTab={tab}
      basePath="/admin/revenue/liabilities"
      search="Search sellers by name or email..."
      liveFilters={{ q }}
      columns={['Seller', 'Balance', 'In hold', 'Available', 'In progress', 'Payout']}
      rows={rows.map((r) => [
        <span key="s">
          <b>{r.seller ?? 'Seller'}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>{r.email ?? r.sellerId}</small>
        </span>,
        <span key="b" style={{ color: r.negative ? '#b91c1c' : undefined, fontWeight: 700 }}>{money(r.balanceMinor, r.currency)}</span>,
        money(r.pendingMinor, r.currency),
        money(r.availableMinor, r.currency),
        money(r.inFlightMinor, r.currency),
        r.eligible ? (
          <StatusPill key="e" tone="green">eligible</StatusPill>
        ) : (
          <small key="e" style={{ color: 'var(--muted)' }}>{r.reasons.join(' · ')}</small>
        ),
      ])}
      empty={{ icon: <Landmark size={40} />, title: d ? 'No seller balances' : 'Liabilities unavailable', text: d ? 'Balances appear after the first marketplace sale.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="Payouts are requested by sellers and approved by a different administrator in Marketplace Management → Commissions & Payouts. A negative balance (refund after payout) is recovered from future earnings."
      actions={<Link href="/admin/marketplace/payouts">Payout approvals</Link>}
    />
  );
}
