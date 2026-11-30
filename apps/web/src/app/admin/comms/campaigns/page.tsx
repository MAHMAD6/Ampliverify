import { Clock3, Mail, MailCheck, ShieldOff } from 'lucide-react';
import { Field, Input, Notice, Panel, Select } from '@/components/ui';
import { ActionButton, ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { CAMPAIGN_TONE, type EmailCampaign, type MessageTemplate, statusLabel } from '@/lib/comms';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Email Campaigns' };

/**
 * Email Campaigns (V12 Communications Center; AT-059). Campaigns go only to
 * the confirmed newsletter list, are approved by a second administrator, and
 * check the suppression list again for each recipient at send time.
 */
export default async function CampaignsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const [data, templates, { me }] = await Promise.all([adminGet<EmailCampaign[]>('/admin/comms/campaigns'), adminGet<MessageTemplate[]>('/admin/comms/templates'), getAppContext()]);
  const all = data ?? [];
  const usable = (templates ?? []).filter((t) => t.status === 'APPROVED' && t.purpose === 'MARKETING');
  const rows = all.filter((c) => (tab === 'all' ? true : c.status === tab) && matchesQ(q, c.name, c.template.name));
  const sum = (k: 'sentCount' | 'suppressedCount') => all.reduce((s, c) => s + c[k], 0);
  return (
    <AdminList
      section="Communications Center"
      title="Email Campaigns"
      description="Newsletter campaigns: consented audience only, approved by a second administrator, suppression checked per recipient."
      about={{ title: 'Who receives a campaign?', text: 'Only newsletter subscribers who confirmed their address (double opt-in). Anyone on the suppression list at send time is skipped and counted as suppressed, even if they were subscribed when the campaign was requested.' }}
      metrics={[
        { label: 'Awaiting approval', icon: <Clock3 size={24} />, tone: 'amber', value: data ? all.filter((c) => c.status === 'PENDING_APPROVAL').length : undefined },
        { label: 'Messages sent', icon: <MailCheck size={24} />, tone: 'green', value: data ? sum('sentCount').toLocaleString() : undefined },
        { label: 'Skipped (suppressed)', icon: <ShieldOff size={24} />, tone: 'slate', value: data ? sum('suppressedCount').toLocaleString() : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All' },
        { key: 'PENDING_APPROVAL', label: 'Awaiting approval' },
        { key: 'SENDING', label: 'Sending' },
        { key: 'SENT', label: 'Sent' },
      ]}
      activeTab={tab}
      basePath="/admin/comms/campaigns"
      search="Search campaigns..."
      liveFilters={{ q }}
      columns={['Campaign', 'Audience at request', 'Results', 'Status', 'Action']}
      rows={rows.map((c) => [
        <span key="n" style={{ display: 'block', maxWidth: 260 }}>
          <b>{c.name}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {c.template.name} (v{c.template.version}) · {dateTime(c.createdAt)}
          </small>
        </span>,
        <small key="a">
          {c.audienceCount.toLocaleString()} confirmed subscribers
          {c.audienceProof?.suppressedAtRequest ? <span style={{ display: 'block', color: 'var(--muted)' }}>{c.audienceProof.suppressedAtRequest} suppressed at request</span> : null}
        </small>,
        <small key="r">{c.status === 'SENT' || c.status === 'SENDING' ? `${c.sentCount} sent · ${c.suppressedCount} suppressed · ${c.failedCount} failed` : '—'}</small>,
        <span key="s">
          <StatusPill tone={CAMPAIGN_TONE[c.status]}>{statusLabel(c.status)}</StatusPill>
          {c.decisionNote && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 200 }}>{c.decisionNote}</small>}
        </span>,
        <div key="x" style={{ display: 'grid', gap: 6 }}>
          {c.status === 'PENDING_APPROVAL' &&
            (me?.id === c.requestedBy ? (
              <small style={{ color: 'var(--muted)' }}>Awaiting another admin</small>
            ) : (
              <details>
                <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Decide</summary>
                <ApiForm path={`/admin/comms/campaigns/${c.id}/decision`} submitLabel="Submit decision" successMessage="Decision recorded." revalidate={['/admin/comms/campaigns']}>
                  <Select name="approve" data-type="bool" defaultValue="true" aria-label="Decision">
                    <option value="true">Approve and send</option>
                    <option value="false">Reject</option>
                  </Select>
                  <Input name="note" required minLength={5} maxLength={2000} placeholder="Review note" aria-label="Decision note" />
                </ApiForm>
              </details>
            ))}
          {['PENDING_APPROVAL', 'APPROVED', 'SENDING'].includes(c.status) && (
            <ActionButton path={`/admin/comms/campaigns/${c.id}/cancel`} size="sm" variant="secondary" confirm="Cancel this campaign? Messages already sent cannot be recalled." revalidate={['/admin/comms/campaigns']} successMessage="Campaign cancelled.">
              Cancel
            </ActionButton>
          )}
        </div>,
      ])}
      empty={{ icon: <Mail size={40} />, title: data ? 'No campaigns yet' : 'Campaigns unavailable', text: data ? 'Request a campaign below once a marketing template is approved.' : 'Your account cannot read campaigns, or the API is unavailable.' }}
      footnote="Requests, approvals, cancellations and send results are audited. Recipients and campaigns cannot be deleted."
    >
      {usable.length === 0 ? (
        <Notice tone="amber" title="No approved marketing template">
          A campaign needs an approved marketing template. Propose one in Templates and have another administrator approve it.
        </Notice>
      ) : (
        <Panel title="Request a campaign" description="The audience is counted now and recorded as proof; a different administrator approves the send.">
          <ApiForm path="/admin/comms/campaigns" submitLabel="Submit for Approval" resetOnSuccess successMessage="Campaign submitted for approval." revalidate={['/admin/comms/campaigns']} extra={{ audience: 'NEWSLETTER' }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <Field label="Name" htmlFor="cp-name">
                <Input id="cp-name" name="name" required minLength={2} maxLength={160} />
              </Field>
              <Field label="Template" htmlFor="cp-template">
                <Select id="cp-template" name="templateId" required>
                  {usable.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (v{t.version})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Audience" htmlFor="cp-aud">
                <Input id="cp-aud" value="Confirmed newsletter subscribers" disabled readOnly />
              </Field>
            </div>
          </ApiForm>
        </Panel>
      )}
    </AdminList>
  );
}
