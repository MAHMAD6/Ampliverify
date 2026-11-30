import { Send } from 'lucide-react';
import { Field, Input, Notice, Panel, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { type ChatConversation, personName } from '@/lib/comms';

export const metadata = { title: 'Direct Messages' };

/**
 * Direct Messages (V12 Communications Center): an agent opens a private
 * conversation with one customer. It is a live chat conversation, so the
 * customer sees it in their account and replies there.
 */
export default async function DirectMessagesPage({ searchParams }: { searchParams: Promise<{ q?: string; to?: string }> }) {
  const { q, to } = await searchParams;
  const data = await adminGet<ChatConversation[]>('/admin/chats?status=mine');
  const rows = (data ?? []).filter((c) => matchesQ(q, c.subject, c.customer?.email, c.customer?.displayName));
  return (
    <AdminList
      section="Communications Center"
      title="Direct Messages"
      description="Message one customer privately. They see it under Support in their account and can reply."
      basePath="/admin/comms/direct"
      search="Search your open conversations..."
      liveFilters={{ q }}
      columns={['Conversation', 'Customer', 'Last activity', 'Status']}
      rows={rows.map((c) => [
        <a key="s" href={`/admin/comms/chats/${c.id}`} style={{ color: 'var(--blue)', fontWeight: 600 }}>
          {c.subject}
        </a>,
        <small key="c">{personName(c.customer)}</small>,
        <small key="l">{dateTime(c.lastAt)}</small>,
        <StatusPill key="st" tone="green">
          open
        </StatusPill>,
      ])}
      empty={{ icon: <Send size={40} />, title: data ? 'No open conversations assigned to you' : 'Direct messages unavailable', text: data ? 'Start one below.' : 'Your account cannot use live chat, or the API is unavailable.' }}
      footnote="Direct messages are audited and cannot be deleted. Do not use them for marketing; use Email Campaigns, which only reach consenting subscribers."
    >
      <Notice tone="blue" title="Find the customer first">
        Copy the user ID from the customer&apos;s profile in All Registered Customers or Customer 360°.
      </Notice>
      <Panel title="New direct message">
        <ApiForm path="/admin/chats" submitLabel="Send Message" resetOnSuccess successMessage="Message sent." revalidate={['/admin/comms/direct']}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            <Field label="Customer user ID" htmlFor="dm-user">
              <Input id="dm-user" name="userId" required defaultValue={to ?? ''} pattern="[0-9a-fA-F-]{36}" placeholder="00000000-0000-0000-0000-000000000000" />
            </Field>
            <Field label="Subject" htmlFor="dm-subject">
              <Input id="dm-subject" name="subject" required minLength={2} maxLength={200} />
            </Field>
          </div>
          <Field label="Message" htmlFor="dm-body">
            <Textarea id="dm-body" name="message" rows={4} required maxLength={4000} />
          </Field>
        </ApiForm>
      </Panel>
    </AdminList>
  );
}
