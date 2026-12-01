import Link from 'next/link';
import { Notice, Panel, DataTable } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusBadge } from '@/components/market/parts';
import { adminGet, dateTime } from '@/lib/admin-data';
import { type Case, CASE_STATUS, money } from '@/lib/marketplace';

export const metadata = { title: 'Marketplace Disputes' };

type AdminCase = Case & { buyer: { email: string; displayName: string | null }; order: { id: string; title: string; amountMinor: number; refundedMinor: number; currency: string; status: string; paidAt: string | null } | null };

/**
 * Marketplace Disputes (V12 Support & Disputes): card disputes on marketplace
 * orders. A dispute holds the seller's earnings for that order until it is
 * resolved; decisions are recorded under Transactions & Disputes.
 */
export default async function MarketplaceDisputesPage() {
  const cases = await adminGet<AdminCase[]>('/admin/marketplace/cases?kind=DISPUTE');
  return (
    <>
      <AdminHeader section="Support & Disputes" title="Marketplace Disputes" description="Card disputes on marketplace orders, opened automatically from Stripe." />
      {!cases ? (
        <Notice tone="amber" title="Marketplace disputes unavailable">
          Your account cannot manage the marketplace, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <Panel title="Disputes" actions={<Link href="/admin/marketplace/transactions?cases=ALL">Record decisions →</Link>}>
            <DataTable
              columns={['Opened', 'Order', 'Buyer', 'Paid', 'Disputed', 'Reason', 'Status']}
              empty="No marketplace disputes."
              rows={cases.map((c) => {
                const currency = c.order?.currency ?? 'USD';
                return [
                  dateTime(c.createdAt),
                  c.order?.title ?? '—',
                  c.buyer.displayName ?? c.buyer.email,
                  c.order ? money(c.order.amountMinor, currency) : '—',
                  money(c.requestedAmountMinor, currency),
                  <small key="r">{c.reason}</small>,
                  <StatusBadge key="s" map={CASE_STATUS} value={c.status} />,
                ];
              })}
            />
          </Panel>
          <Notice tone="blue" title="Responding to a dispute">
            Submit evidence in the Stripe Dashboard. The outcome is recorded here when you close the case; seller payouts for the order stay on hold until then.
          </Notice>
        </div>
      )}
    </>
  );
}
