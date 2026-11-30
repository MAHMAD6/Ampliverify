import { BookOpen } from 'lucide-react';
import { DataTable, Panel } from '@/components/ui';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { money, PeriodForm, periodQuery, type Period } from '@/lib/finance';

export const metadata = { title: 'Vendor Earnings Ledger' };

type Entry = { id: string; sellerId: string; seller: string; type: string; currency: string; amountMinor: string; orderId: string | null; payoutId: string | null; memo: string | null; availableAt: string; createdAt: string };
type Data = { period: Period; totals: { type: string; currency: string; count: number; amountMinor: string }[]; entries: Entry[] };

const TYPES = ['SALE', 'PLATFORM_FEE', 'REFUND', 'PAYOUT', 'PAYOUT_REVERSAL', 'ADJUSTMENT'];
const TONE: Record<string, 'green' | 'slate' | 'red' | 'blue' | 'amber'> = { SALE: 'green', PLATFORM_FEE: 'slate', REFUND: 'red', PAYOUT: 'blue', PAYOUT_REVERSAL: 'amber', ADJUSTMENT: 'amber' };
const label = (t: string) => t.charAt(0) + t.slice(1).toLowerCase().replace(/_/g, ' ');

/** Vendor Earnings Ledger (V12): the append-only seller ledger. Balances are sums of these entries; nothing is edited in place. */
export default async function VendorLedgerPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; type?: string; sellerId?: string; q?: string }> }) {
  const { from, to, type, sellerId, q } = await searchParams;
  const qs = new URLSearchParams(periodQuery(from, to).slice(1));
  if (type && TYPES.includes(type)) qs.set('type', type);
  if (sellerId) qs.set('sellerId', sellerId);
  const d = await adminGet<Data>(`/admin/finance/seller-ledger${qs.size ? `?${qs}` : ''}`);
  const rows = (d?.entries ?? []).filter((e) => matchesQ(q, e.seller, e.memo, e.orderId, e.payoutId));
  return (
    <AdminList
      section="Marketplace Management"
      title="Vendor Earnings Ledger"
      description="Every sale, platform fee, refund, payout and adjustment posted to seller balances."
      basePath="/admin/marketplace/ledger"
      search="Search by seller, memo, order or payout..."
      liveFilters={{ q }}
      selects={[{ name: 'type', value: type, options: ['All entry types', ...TYPES.map((t) => [t, label(t)] as [string, string])] }]}
      columns={['Date', 'Seller', 'Type', 'Amount', 'Available', 'Reference']}
      rows={rows.map((e) => [
        dateTime(e.createdAt),
        <b key="s">{e.seller}</b>,
        <StatusPill key="t" tone={TONE[e.type] ?? 'slate'}>{label(e.type)}</StatusPill>,
        <span key="a" style={{ fontWeight: 700, color: e.amountMinor.startsWith('-') ? '#b91c1c' : undefined }}>{money(e.amountMinor, e.currency)}</span>,
        dateTime(e.availableAt),
        <small key="r">{e.orderId ? `Order ${e.orderId.slice(0, 8)}` : e.payoutId ? `Payout ${e.payoutId.slice(0, 8)}` : (e.memo ?? '—')}</small>,
      ])}
      empty={{ icon: <BookOpen size={40} />, title: d ? 'No ledger entries in this period' : 'Ledger unavailable', text: d ? 'Entries appear when orders are paid, refunded or paid out.' : 'Your account cannot read billing data, or the API is unavailable.' }}
      footnote="Shows the latest 500 entries for the filters. Use Financial Reports & Exports for the complete seller ledger."
    >
      <PeriodForm from={from} to={to} label={d?.period.label} extra={{ type, sellerId }} />
      {d && d.totals.length > 0 && (
        <Panel title="Totals for the period">
          <DataTable columns={['Type', 'Entries', 'Amount']} rows={d.totals.map((t) => [label(t.type), t.count, money(t.amountMinor, t.currency)])} />
        </Panel>
      )}
    </AdminList>
  );
}
