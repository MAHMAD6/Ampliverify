import Link from 'next/link';
import { DataTable, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';

export const metadata = { title: 'Customer Activity & Data Requests' };

type DataRequests = {
  exports: { id: string; status: string; sizeBytes: number | null; error: string | null; createdAt: string; completedAt: string | null; expiresAt: string | null; workspace: { id: string; name: string }; requester: { id: string; email: string } }[];
  privacy: { id: string; name: string; email: string; status: string; createdAt: string; handledAt: string | null }[];
};

const EXPORT_TONE: Record<string, 'green' | 'amber' | 'red' | 'slate' | 'blue'> = { QUEUED: 'blue', RUNNING: 'amber', SUCCEEDED: 'green', FAILED: 'red', CANCELED: 'slate' };
const size = (n: number | null) => (n === null ? '—' : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

/**
 * Customer Activity & Data Requests (V12): workspace data exports customers
 * requested, and privacy enquiries from the contact form. Export files are
 * downloadable only by the workspace; this view shows status, not content.
 */
export default async function DataRequestsPage() {
  const d = await adminGet<DataRequests>('/admin/customer-insights/data-requests');
  return (
    <>
      <AdminHeader section="Customer & Marketplace Users" title="Customer Activity & Data Requests" description="Data exports requested by customers and privacy enquiries. Per-customer activity is on each Customer 360° profile." />
      {!d ? (
        <Notice tone="amber" title="Data requests unavailable">
          Your account cannot read customer records, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <Panel title="Data exports" description="Customers export their workspace data from Workspace settings. Files expire automatically.">
            <DataTable
              columns={['Workspace', 'Requested by', 'Status', 'Size', 'Requested', 'Completed', 'Expires']}
              empty="No export requests."
              rows={d.exports.map((e) => [
                e.workspace.name,
                <Link key="u" href={`/admin/customers/${e.requester.id}`}>
                  {e.requester.email}
                </Link>,
                <StatusPill key="s" tone={EXPORT_TONE[e.status] ?? 'slate'}>
                  {e.status.toLowerCase()}
                </StatusPill>,
                e.error ? <small key="e">{e.error.slice(0, 120)}</small> : size(e.sizeBytes),
                dateTime(e.createdAt),
                e.completedAt ? dateTime(e.completedAt) : '—',
                e.expiresAt ? dateTime(e.expiresAt) : '—',
              ])}
            />
          </Panel>
          <Panel title="Privacy enquiries" description="Contact form messages under the Privacy topic (access, correction or deletion requests). Answer them from Contact Messages.">
            <DataTable
              columns={['From', 'Email', 'Status', 'Received', 'Handled']}
              empty="No privacy enquiries."
              rows={d.privacy.map((p) => [
                p.name,
                p.email,
                <StatusPill key="s" tone={p.status === 'OPEN' ? 'amber' : 'green'}>
                  {p.status.toLowerCase().replace(/_/g, ' ')}
                </StatusPill>,
                dateTime(p.createdAt),
                p.handledAt ? dateTime(p.handledAt) : '—',
              ])}
            />
          </Panel>
          <Notice tone="blue" title="Account deletion">
            Deleting a customer account follows the retention policy and is done from the customer&apos;s profile; billing and audit records are kept as the law requires.
          </Notice>
        </div>
      )}
    </>
  );
}
