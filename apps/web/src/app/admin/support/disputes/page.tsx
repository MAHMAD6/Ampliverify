import Link from 'next/link';
import { DataTable, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';
import { formatMoney } from '@/lib/format';

export const metadata = { title: 'Billing Disputes' };

type BillingDisputes = {
  creditPurchases: { at: string; purchaseId: string | null; workspace: { id: string; name: string } | null; providerPaymentId: string | null; amountMinor: string | null; currency: string | null; credits: string | null; status: string | null }[];
  events: { id: string; eventType: string; providerEventId: string; status: string; receivedAt: string }[];
  openMarketplaceDisputes: number;
};

/**
 * Billing Disputes (V12 Support & Disputes): card disputes reported by Stripe.
 * Credits are never reversed automatically; staff reconcile under Credits if
 * policy allows. Responding to a dispute happens in the Stripe Dashboard.
 */
export default async function BillingDisputesPage() {
  const d = await adminGet<BillingDisputes>('/admin/customer-insights/billing-disputes');
  return (
    <>
      <AdminHeader section="Support & Disputes" title="Billing Disputes" description="Card disputes on subscription and credit payments, as reported by Stripe." />
      {!d ? (
        <Notice tone="amber" title="Billing disputes unavailable">
          Your account cannot read billing data, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          {d.openMarketplaceDisputes > 0 && (
            <Notice tone="amber" title={`${d.openMarketplaceDisputes} open marketplace dispute${d.openMarketplaceDisputes === 1 ? '' : 's'}`}>
              Disputes on marketplace orders are handled under <Link href="/admin/support/disputes/marketplace">Marketplace Disputes</Link>.
            </Notice>
          )}
          <Panel title="Disputed credit purchases" description="Credits were not changed automatically. Reconcile under Billing → Credits & Adjustments if policy permits.">
            <DataTable
              columns={['Reported', 'Workspace', 'Payment', 'Amount', 'Credits', 'Purchase status']}
              empty="No disputed credit purchases."
              rows={d.creditPurchases.map((c) => [
                dateTime(c.at),
                c.workspace?.name ?? '—',
                <code key="p">{c.providerPaymentId ?? '—'}</code>,
                c.amountMinor && c.currency ? formatMoney(c.amountMinor, c.currency) : '—',
                c.credits ?? '—',
                c.status ? (
                  <StatusPill key="s" tone={c.status === 'SUCCEEDED' ? 'green' : 'amber'}>
                    {c.status.toLowerCase()}
                  </StatusPill>
                ) : (
                  '—'
                ),
              ])}
            />
          </Panel>
          <Panel title="Stripe dispute events" description="Every dispute notification received, including marketplace orders. Respond to the dispute with evidence in the Stripe Dashboard.">
            <DataTable
              columns={['Received', 'Event', 'Stripe event', 'Processing']}
              empty="No dispute events received."
              rows={d.events.map((e) => [
                dateTime(e.receivedAt),
                e.eventType.replace('charge.dispute.', 'dispute '),
                <code key="i">{e.providerEventId}</code>,
                <StatusPill key="s" tone={e.status === 'PROCESSED' ? 'green' : e.status === 'FAILED' ? 'red' : 'slate'}>
                  {e.status.toLowerCase()}
                </StatusPill>,
              ])}
            />
          </Panel>
        </div>
      )}
    </>
  );
}
