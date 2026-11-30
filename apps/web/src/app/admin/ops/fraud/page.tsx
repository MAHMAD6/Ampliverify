import Link from 'next/link';
import { DataTable, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { adminGet, dateTime } from '@/lib/admin-data';
import { formatMoney } from '@/lib/format';

export const metadata = { title: 'Fraud & Abuse' };

type Signals = {
  paymentDisputes: { id: string; eventType: string; providerEventId: string; receivedAt: string }[];
  openCases: { kind: string; count: number }[];
  newRestrictions30d: number;
  failedPayouts: { id: string; sellerId: string; amountMinor: string; currency: string; failureReason: string | null; createdAt: string }[];
  referralBursts: { partnerId: string; referrals24h: number; partner: { displayName: string; code: string } | null }[];
  usageSpikes: { workspaceId: string; name: string | null; units24h: number; dailyAverage30d: number }[];
};

const link = (href: string, label: string) => (
  <Link href={href} style={{ color: 'var(--blue)', fontSize: 13 }}>
    {label} →
  </Link>
);

/**
 * Fraud & Abuse (V12 WP6): review signals from stored records. Nothing here
 * blocks anyone automatically; staff act from the linked screens.
 */
export default async function FraudPage() {
  const f = await adminGet<Signals>('/admin/ops/fraud');
  return (
    <>
      <AdminHeader section="System Operations & Security" title="Fraud & Abuse" description="Signals worth a human review: payment disputes, open marketplace cases, failed payouts, referral bursts and unusual usage." />
      {!f ? (
        <Notice tone="amber" title="Signals unavailable">
          Your account cannot read operations data, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
            <Panel title="Open marketplace cases" actions={link('/admin/marketplace/transactions', 'Review')}>
              <DataTable columns={['Kind', 'Open']} rows={f.openCases.map((c) => [c.kind.toLowerCase(), c.count])} empty="No open cases." />
            </Panel>
            <Panel title="Restrictions" actions={link('/admin/moderation/restricted', 'Review')}>
              <p style={{ fontSize: 14 }}>{f.newRestrictions30d.toLocaleString()} active restrictions placed in the last 30 days.</p>
            </Panel>
          </div>
          <Panel title="Card payment disputes (30 days)" description="From Stripe webhook events. Respond in the Stripe Dashboard before the deadline.">
            <DataTable columns={['Received', 'Event', 'Stripe event']} rows={f.paymentDisputes.map((d) => [dateTime(d.receivedAt), d.eventType, <code key="e">{d.providerEventId}</code>])} empty="No disputes received." />
          </Panel>
          <Panel title="Referral bursts (24 hours)" description="Partners with 10 or more attributed sign-ups in a day." actions={link('/admin/partners/directory', 'Partners')}>
            <DataTable columns={['Partner', 'Code', 'Sign-ups (24h)']} rows={f.referralBursts.map((r) => [r.partner?.displayName ?? r.partnerId, r.partner?.code ?? '—', r.referrals24h])} empty="No unusual referral activity." />
          </Panel>
          <Panel title="Usage spikes (24 hours)" description="Workspaces using more than five times their 30-day daily average (at least 50 units)." actions={link('/admin/usage?tab=workspaces', 'Usage')}>
            <DataTable columns={['Workspace', 'Units (24h)', 'Daily average (30 days)']} rows={f.usageSpikes.map((u) => [u.name ?? u.workspaceId, u.units24h.toLocaleString('en-US'), u.dailyAverage30d.toLocaleString('en-US')])} empty="No unusual usage." />
          </Panel>
          <Panel title="Failed seller payouts (30 days)" actions={link('/admin/marketplace/payouts', 'Payouts')}>
            <DataTable columns={['Requested', 'Amount', 'Reason']} rows={f.failedPayouts.map((p) => [dateTime(p.createdAt), formatMoney(p.amountMinor, p.currency), p.failureReason ?? '—'])} empty="No failed payouts." />
          </Panel>
        </div>
      )}
    </>
  );
}
