import { Archive, Megaphone, Radio } from 'lucide-react';
import { Field, Input, Panel, Select, Textarea } from '@/components/ui';
import { ActionButton, ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import type { Announcement } from '@/lib/comms';

export const metadata = { title: 'Announcements' };

const AUDIENCE = { ALL: 'Everyone', CUSTOMERS: 'Customers', SELLERS: 'Marketplace sellers' } as const;
const TONE = { INFO: 'blue', WARNING: 'amber', MAINTENANCE: 'red' } as const;

/** Announcements (V12 Communications Center): in-app notices shown to signed-in users during their window. */
export default async function AnnouncementsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const data = await adminGet<Announcement[]>('/admin/comms/announcements');
  const all = data ?? [];
  const now = Date.now();
  const live = (a: Announcement) => a.status === 'PUBLISHED' && Date.parse(a.startsAt) <= now && (!a.endsAt || Date.parse(a.endsAt) > now);
  const rows = all.filter((a) => (tab === 'all' ? true : tab === 'live' ? live(a) : a.status === tab) && matchesQ(q, a.title, a.body));
  const status = (a: Announcement) => [
    a.status !== 'PUBLISHED' && (
      <ActionButton key="p" path={`/admin/comms/announcements/${a.id}/status`} body={{ status: 'PUBLISHED' }} size="sm" revalidate={['/admin/comms/announcements']} successMessage="Published.">
        Publish
      </ActionButton>
    ),
    a.status !== 'ARCHIVED' && (
      <ActionButton key="a" path={`/admin/comms/announcements/${a.id}/status`} body={{ status: 'ARCHIVED' }} size="sm" variant="secondary" revalidate={['/admin/comms/announcements']} successMessage="Archived.">
        Archive
      </ActionButton>
    ),
  ];
  return (
    <AdminList
      section="Communications Center"
      title="Announcements"
      description="In-app notices and maintenance messages shown at the top of the app for their time window."
      metrics={[
        { label: 'Showing now', icon: <Radio size={24} />, tone: 'green', value: data ? all.filter(live).length : undefined },
        { label: 'Drafts', icon: <Megaphone size={24} />, tone: 'amber', value: data ? all.filter((a) => a.status === 'DRAFT').length : undefined },
        { label: 'Archived', icon: <Archive size={24} />, tone: 'slate', value: data ? all.filter((a) => a.status === 'ARCHIVED').length : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All' },
        { key: 'live', label: 'Showing now' },
        { key: 'DRAFT', label: 'Drafts' },
        { key: 'ARCHIVED', label: 'Archived' },
      ]}
      activeTab={tab}
      basePath="/admin/comms/announcements"
      search="Search announcements..."
      liveFilters={{ q }}
      columns={['Announcement', 'Audience', 'Window', 'Status', 'Action']}
      rows={rows.map((a) => [
        <span key="t" style={{ display: 'block', maxWidth: 320 }}>
          <b>{a.title}</b>
          <small style={{ display: 'block', color: 'var(--muted)', whiteSpace: 'pre-wrap' }}>{a.body}</small>
        </span>,
        <small key="au">
          {AUDIENCE[a.audience]}
          <br />
          <StatusPill tone={TONE[a.tone]}>{a.tone.toLowerCase()}</StatusPill>
        </small>,
        <small key="w">
          From {dateTime(a.startsAt)}
          <br />
          {a.endsAt ? `Until ${dateTime(a.endsAt)}` : 'No end date'}
        </small>,
        <StatusPill key="s" tone={live(a) ? 'green' : a.status === 'DRAFT' ? 'amber' : 'slate'}>
          {live(a) ? 'showing' : a.status.toLowerCase()}
        </StatusPill>,
        <div key="x" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {status(a)}
        </div>,
      ])}
      empty={{ icon: <Megaphone size={40} />, title: data ? 'No announcements yet' : 'Announcements unavailable', text: data ? 'Create one below; it stays a draft until you publish it.' : 'Your account cannot read announcements, or the API is unavailable.' }}
      footnote="Creating, publishing and archiving announcements is audited."
    >
      <Panel title="New announcement" description="Saved as a draft. Publish it from the list when ready.">
        <ApiForm path="/admin/comms/announcements" submitLabel="Save Draft" resetOnSuccess successMessage="Draft saved." revalidate={['/admin/comms/announcements']}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Field label="Title" htmlFor="an-title">
              <Input id="an-title" name="title" required minLength={2} maxLength={160} />
            </Field>
            <Field label="Audience" htmlFor="an-aud">
              <Select id="an-aud" name="audience" defaultValue="ALL">
                <option value="ALL">Everyone</option>
                <option value="CUSTOMERS">Customers</option>
                <option value="SELLERS">Marketplace sellers</option>
              </Select>
            </Field>
            <Field label="Type" htmlFor="an-tone">
              <Select id="an-tone" name="tone" defaultValue="INFO">
                <option value="INFO">Information</option>
                <option value="WARNING">Warning</option>
                <option value="MAINTENANCE">Maintenance</option>
              </Select>
            </Field>
            <Field label="Starts (UTC)" htmlFor="an-start" hint="Empty = now.">
              <Input id="an-start" name="startsAt" type="datetime-local" data-type="utc" />
            </Field>
            <Field label="Ends (UTC)" htmlFor="an-end" hint="Empty = until archived.">
              <Input id="an-end" name="endsAt" type="datetime-local" data-type="utc" />
            </Field>
          </div>
          <Field label="Message" htmlFor="an-body">
            <Textarea id="an-body" name="body" rows={3} required minLength={2} maxLength={2000} />
          </Field>
        </ApiForm>
      </Panel>
    </AdminList>
  );
}
