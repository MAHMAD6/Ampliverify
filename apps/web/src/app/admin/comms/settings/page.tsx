import { Ban, MailX, ShieldOff } from 'lucide-react';
import { Field, Input, Notice, Panel, Select } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime } from '@/lib/admin-data';
import type { Suppression } from '@/lib/comms';

export const metadata = { title: 'Communications Settings' };

const REASON_TONE: Record<string, 'red' | 'amber' | 'slate' | 'blue'> = { COMPLAINT: 'red', BOUNCE: 'amber', UNSUBSCRIBED: 'blue', MANUAL: 'slate' };

/**
 * Communications Settings (V12): the email suppression list. Unsubscribes and
 * complaints are locked; bounces and manual entries can be lifted with a reason.
 */
export default async function CommunicationsSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const data = await adminGet<Suppression[]>(`/admin/comms/suppressions${q ? `?q=${encodeURIComponent(q)}` : ''}`);
  const all = data ?? [];
  const rows = all.filter((s) => tab === 'all' || s.reason === tab);
  return (
    <AdminList
      section="Communications Center"
      title="Communications Settings"
      description="Suppression list: addresses that must not receive marketing email, or any email."
      about={{ title: 'How is the list used?', text: 'Campaigns check every recipient against this list at send time. "Marketing" entries block newsletters only; "All email" entries also block transactional messages sent through campaigns. Unsubscribe links add entries automatically.' }}
      metrics={[
        { label: 'Suppressed addresses', icon: <ShieldOff size={24} />, tone: 'slate', value: data ? all.length : undefined },
        { label: 'Unsubscribed', icon: <MailX size={24} />, tone: 'blue', value: data ? all.filter((s) => s.reason === 'UNSUBSCRIBED').length : undefined },
        { label: 'Bounces & complaints', icon: <Ban size={24} />, tone: 'red', value: data ? all.filter((s) => s.reason === 'BOUNCE' || s.reason === 'COMPLAINT').length : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All' },
        { key: 'UNSUBSCRIBED', label: 'Unsubscribed' },
        { key: 'BOUNCE', label: 'Bounced' },
        { key: 'COMPLAINT', label: 'Complaints' },
        { key: 'MANUAL', label: 'Manual' },
      ]}
      activeTab={tab}
      basePath="/admin/comms/settings"
      search="Search by email..."
      liveFilters={{ q }}
      columns={['Email', 'Blocks', 'Reason', 'Added', 'Action']}
      rows={rows.map((s) => [
        <b key="e">{s.email}</b>,
        <small key="sc">{s.scope === 'ALL' ? 'All email' : 'Marketing'}</small>,
        <span key="r">
          <StatusPill tone={REASON_TONE[s.reason] ?? 'slate'}>{s.reason.toLowerCase()}</StatusPill>
          {s.note && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 220 }}>{s.note}</small>}
        </span>,
        <small key="d">
          {dateTime(s.createdAt)}
          <br />
          {s.source ?? ''}
        </small>,
        s.reason === 'UNSUBSCRIBED' || s.reason === 'COMPLAINT' ? (
          <small key="x" style={{ color: 'var(--muted)' }}>
            Locked
          </small>
        ) : (
          <details key="x">
            <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Remove</summary>
            <ApiForm method="DELETE" path={`/admin/comms/suppressions/${s.id}`} submitLabel="Remove" successMessage="Removed from the suppression list." revalidate={['/admin/comms/settings']}>
              <Input name="reason" required minLength={5} maxLength={1000} placeholder="Why can this address receive email again?" aria-label="Reason" />
            </ApiForm>
          </details>
        ),
      ])}
      empty={{ icon: <ShieldOff size={40} />, title: data ? 'No suppressed addresses' : 'Suppression list unavailable', text: data ? 'Unsubscribes, bounces and complaints will appear here.' : 'Your account cannot read the suppression list, or the API is unavailable.' }}
      footnote="Adding and removing suppressions is audited."
    >
      <Notice tone="blue" title="Bounce and complaint processing">
        Provider bounce and complaint notifications are not connected yet. Add those addresses here so campaigns skip them.
      </Notice>
      <Panel title="Add a suppression">
        <ApiForm path="/admin/comms/suppressions" submitLabel="Add to List" resetOnSuccess successMessage="Address suppressed." revalidate={['/admin/comms/settings']}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Field label="Email" htmlFor="sp-email">
              <Input id="sp-email" name="email" type="email" required maxLength={254} />
            </Field>
            <Field label="Blocks" htmlFor="sp-scope">
              <Select id="sp-scope" name="scope" defaultValue="MARKETING">
                <option value="MARKETING">Marketing only</option>
                <option value="ALL">All email</option>
              </Select>
            </Field>
            <Field label="Reason" htmlFor="sp-reason">
              <Select id="sp-reason" name="reason" defaultValue="MANUAL">
                <option value="MANUAL">Manual</option>
                <option value="BOUNCE">Hard bounce</option>
                <option value="COMPLAINT">Spam complaint</option>
              </Select>
            </Field>
            <Field label="Note" htmlFor="sp-note">
              <Input id="sp-note" name="note" maxLength={500} data-type="nullable" />
            </Field>
          </div>
        </ApiForm>
      </Panel>
    </AdminList>
  );
}
