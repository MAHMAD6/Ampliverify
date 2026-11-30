import { CheckCircle2, Clock3, FileText } from 'lucide-react';
import { Field, Input, Notice, Panel, Select, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { APPROVAL_TONE, type MessageTemplate, statusLabel } from '@/lib/comms';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Message Templates' };

/**
 * Templates (V12 Communications Center): versioned email templates approved by
 * a second administrator. Marketing templates must carry {{unsubscribeUrl}};
 * substitution is limited to an allowlist of variables.
 */
export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const [data, { me }] = await Promise.all([adminGet<MessageTemplate[]>('/admin/comms/templates'), getAppContext()]);
  const all = data ?? [];
  const rows = all.filter((t) => (tab === 'all' ? true : t.status === tab) && matchesQ(q, t.key, t.name, t.subject));
  return (
    <AdminList
      section="Communications Center"
      title="Templates"
      description="Reusable email templates. Each version is approved by a different administrator before use."
      about={{ title: 'Which variables can a template use?', text: '{{email}} and {{unsubscribeUrl}}. Marketing templates must include {{unsubscribeUrl}} so every message carries a one-click unsubscribe link.' }}
      metrics={[
        { label: 'Approved', icon: <CheckCircle2 size={24} />, tone: 'green', value: data ? all.filter((t) => t.status === 'APPROVED').length : undefined },
        { label: 'Awaiting approval', icon: <Clock3 size={24} />, tone: 'amber', value: data ? all.filter((t) => t.status === 'PENDING_APPROVAL').length : undefined },
        { label: 'Versions recorded', icon: <FileText size={24} />, tone: 'purple', value: data ? all.length : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All' },
        { key: 'PENDING_APPROVAL', label: 'Awaiting approval' },
        { key: 'APPROVED', label: 'Approved' },
        { key: 'RETIRED', label: 'Retired' },
      ]}
      activeTab={tab}
      basePath="/admin/comms/templates"
      search="Search by key, name or subject..."
      liveFilters={{ q }}
      columns={['Template', 'Subject & body', 'Status', 'Action']}
      rows={rows.map((t) => [
        <span key="n" style={{ display: 'block', maxWidth: 240 }}>
          <b>{t.name}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {t.key} · v{t.version} · {t.purpose.toLowerCase()} · {dateTime(t.createdAt)}
          </small>
        </span>,
        <details key="b" style={{ maxWidth: 360 }}>
          <summary style={{ cursor: 'pointer' }}>{t.subject}</summary>
          <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, marginTop: 6 }}>{t.body}</pre>
        </details>,
        <span key="s">
          <StatusPill tone={APPROVAL_TONE[t.status]}>{statusLabel(t.status)}</StatusPill>
          {t.decisionNote && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 200 }}>{t.decisionNote}</small>}
        </span>,
        t.status !== 'PENDING_APPROVAL' ? (
          ''
        ) : me?.id === t.requestedBy ? (
          <small key="a" style={{ color: 'var(--muted)' }}>
            Awaiting another admin
          </small>
        ) : (
          <details key="a">
            <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Decide</summary>
            <ApiForm path={`/admin/comms/templates/${t.id}/decision`} submitLabel="Submit decision" successMessage="Decision recorded." revalidate={['/admin/comms/templates']}>
              <Select name="approve" data-type="bool" defaultValue="true" aria-label="Decision">
                <option value="true">Approve</option>
                <option value="false">Reject</option>
              </Select>
              <Input name="note" required minLength={5} maxLength={2000} placeholder="Review note" aria-label="Decision note" />
            </ApiForm>
          </details>
        ),
      ])}
      empty={{ icon: <FileText size={40} />, title: data ? 'No templates yet' : 'Templates unavailable', text: data ? 'Propose the first template below.' : 'Your account cannot read templates, or the API is unavailable.' }}
      footnote="Template versions cannot be deleted. Approving a new version retires the previous one."
    >
      <Panel title="Propose a template version" description="Submitting with an existing key creates the next version.">
        <ApiForm path="/admin/comms/templates" submitLabel="Submit for Approval" resetOnSuccess successMessage="Template submitted for approval." revalidate={['/admin/comms/templates']}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Field label="Key" htmlFor="tp-key" hint="Lowercase, e.g. monthly-news">
              <Input id="tp-key" name="key" required pattern="[a-z0-9][a-z0-9_.\-]{1,60}" maxLength={62} />
            </Field>
            <Field label="Name" htmlFor="tp-name">
              <Input id="tp-name" name="name" required minLength={2} maxLength={120} />
            </Field>
            <Field label="Purpose" htmlFor="tp-purpose">
              <Select id="tp-purpose" name="purpose" defaultValue="MARKETING">
                <option value="MARKETING">Marketing (newsletter)</option>
                <option value="TRANSACTIONAL">Transactional</option>
              </Select>
            </Field>
          </div>
          <Field label="Subject" htmlFor="tp-subject">
            <Input id="tp-subject" name="subject" required minLength={2} maxLength={200} />
          </Field>
          <Field label="Body (plain text)" htmlFor="tp-body" hint="Marketing templates must include {{unsubscribeUrl}}.">
            <Textarea id="tp-body" name="body" rows={8} required minLength={10} maxLength={50000} />
          </Field>
        </ApiForm>
      </Panel>
      <Notice tone="amber" title="Never test with real customers">
        Send test messages only to internal addresses. Campaigns go only to confirmed newsletter subscribers.
      </Notice>
    </AdminList>
  );
}
