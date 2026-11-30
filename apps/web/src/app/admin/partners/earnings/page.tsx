import { Coins, RotateCcw, Wallet } from 'lucide-react';
import { Input } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { money, moneyText } from '@/lib/finance';
import { PartnerLedgerRow } from '@/lib/partners';

export const metadata = { title: 'Affiliate & Partner Earnings' };

const TYPE_TONE = { EARNING: 'green', REVERSAL: 'red', PAYOUT: 'blue', PAYOUT_REVERSAL: 'amber', ADJUSTMENT: 'slate' } as const;

const sum = (rows: PartnerLedgerRow[]) => {
  const m = new Map<string, bigint>();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0n) + BigInt(r.amountMinor));
  return [...m.entries()].map(([currency, v]) => ({ currency, amountMinor: v.toString() }));
};

/**
 * Affiliate & Partner Earnings and Payout History & Reversals (V12
 * Partnerships & Affiliates). The partner ledger is append-only: a refund,
 * chargeback or fraud finding is recorded as a new reversal entry.
 */
export default async function PartnerEarningsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string; partner?: string }> }) {
  const { tab = 'all', q, partner } = await searchParams;
  const qs = new URLSearchParams();
  if (partner) qs.set('partnerId', partner);
  const data = await adminGet<PartnerLedgerRow[]>(`/admin/partners/ledger${qs.size ? `?${qs}` : ''}`);
  const all = data ?? [];
  const inTab = (r: PartnerLedgerRow) => (tab === 'all' ? true : tab === 'history' ? r.type !== 'EARNING' : r.type === tab);
  const rows = all.filter((r) => inTab(r) && matchesQ(q, r.partner.displayName, r.memo, r.sourceId));
  const now = Date.now();
  return (
    <AdminList
      section="Partnerships & Affiliates"
      title={tab === 'history' || tab === 'REVERSAL' ? 'Payout History & Reversals' : 'Affiliate & Partner Earnings'}
      description="Append-only partner ledger: earnings from paid invoices, reversals and payouts, per currency."
      about={{ title: 'When is an earning available?', text: 'After the program hold period. Held earnings can still be reversed if the customer is refunded. Partner liabilities are kept apart from vendor earnings.' }}
      metrics={[
        { label: 'Earned', icon: <Coins size={24} />, tone: 'green', value: data ? moneyText(sum(all.filter((r) => r.type === 'EARNING'))) : undefined },
        { label: 'Reversed', icon: <RotateCcw size={24} />, tone: 'red', value: data ? moneyText(sum(all.filter((r) => r.type === 'REVERSAL'))) : undefined },
        { label: 'Net owed to partners', icon: <Wallet size={24} />, tone: 'blue', value: data ? moneyText(sum(all)) : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All entries' },
        { key: 'EARNING', label: 'Earnings' },
        { key: 'REVERSAL', label: 'Reversals' },
        { key: 'history', label: 'Payouts & reversals' },
      ]}
      activeTab={tab}
      basePath="/admin/partners/earnings"
      search="Search by partner, memo or source..."
      liveFilters={{ q }}
      columns={['Partner', 'Entry', 'Amount', 'Available', 'Source', 'Action']}
      rows={rows.map((r) => [
        <span key="p">
          <b>{r.partner.displayName}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>{dateTime(r.createdAt)}</small>
        </span>,
        <span key="t">
          <StatusPill tone={TYPE_TONE[r.type]}>{r.type.toLowerCase().replace('_', ' ')}</StatusPill>
          {r.reversed && <small style={{ display: 'block', color: 'var(--muted)' }}>Reversed</small>}
        </span>,
        <b key="a">{money(r.amountMinor, r.currency)}</b>,
        <small key="v">{Date.parse(r.availableAt) > now ? `Held until ${dateTime(r.availableAt)}` : 'Available'}</small>,
        <small key="s" style={{ display: 'block', maxWidth: 260 }}>
          {r.sourceType ? `${r.sourceType} ${r.sourceId ?? ''}` : '—'}
          {r.memo && <span style={{ display: 'block', color: 'var(--muted)' }}>{r.memo}</span>}
        </small>,
        r.type === 'EARNING' && !r.reversed ? (
          <details key="x">
            <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Reverse</summary>
            <ApiForm path={`/admin/partners/ledger/${r.id}/reverse`} submitLabel="Record reversal" successMessage="Reversal recorded.">
              <Input name="reason" required minLength={5} maxLength={500} placeholder="Refund, chargeback or fraud reference" aria-label="Reversal reason" />
            </ApiForm>
          </details>
        ) : (
          ''
        ),
      ])}
      empty={{ icon: <Coins size={40} />, title: data ? 'No partner ledger entries' : 'Partner ledger unavailable', text: data ? 'Earnings appear when a referred customer pays a subscription invoice under an approved program.' : 'Your account cannot read the partner ledger, or the API is unavailable.' }}
      footnote="Reversals are audited and cannot be undone or deleted. Partners cannot have their own earnings reversed by themselves."
    />
  );
}
