import { BarChart3 } from 'lucide-react';
import { DataTable, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { adminGet, date } from '@/lib/admin-data';
import type { DeliveryReport } from '@/lib/comms';

export const metadata = { title: 'Delivery Reports' };

const table = (rows: { label: string; count: number }[], empty: string) =>
  rows.length ? <DataTable columns={['Status', 'Messages']} rows={rows.map((r) => [r.label.toLowerCase().replace(/_/g, ' '), r.count.toLocaleString()])} /> : <p style={{ color: 'var(--muted)', fontSize: 14 }}>{empty}</p>;

/** Delivery Reports (V12 Communications Center): campaign and notification email outcomes over the last 30 days. */
export default async function DeliveryReportPage() {
  const r = await adminGet<DeliveryReport>('/admin/comms/delivery');
  return (
    <>
      <AdminHeader section="Communications Center" title="Delivery Reports" description={r ? `Email outcomes since ${date(r.since)}, from the recipient and delivery records.` : 'Email delivery outcomes.'} />
      {!r ? (
        <Notice tone="amber" title="Report unavailable">
          Your account cannot read delivery reports, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          {!r.emailConfigured && (
            <Notice tone="amber" title="Email sending is not configured">
              Without an email provider, campaign recipients are recorded as failed instead of sent.
            </Notice>
          )}
          <Notice tone="blue" title="Bounces and complaints">
            Provider bounce and complaint events are not connected yet. Add bounced or complaining addresses to the suppression list in Communications Settings so they are skipped.
          </Notice>
          <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
            <Panel title="Campaign recipients" description="Sent, suppressed at send time, failed or pending.">
              {table(r.campaigns.map((c) => ({ label: c.status, count: c.count })), 'No campaign messages in this period.')}
            </Panel>
            <Panel title="Notification emails" description="Account and transactional notifications.">
              {table(r.notifications.map((c) => ({ label: c.status, count: c.count })), 'No notification emails in this period.')}
            </Panel>
            <Panel title="Suppression list" description="All time, by reason.">
              {table(r.suppressions.map((c) => ({ label: c.reason, count: c.count })), 'The suppression list is empty.')}
            </Panel>
          </div>
          <small style={{ color: 'var(--muted)', display: 'flex', gap: 6, alignItems: 'center' }}>
            <BarChart3 size={14} /> Counts come from stored delivery records; nothing is estimated.
          </small>
        </div>
      )}
    </>
  );
}
