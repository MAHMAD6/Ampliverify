import { notFound } from 'next/navigation';
import { KeyValue, Panel } from '@/components/ui';
import { ActionButton } from '@/components/ui/actions';
import { AdminHeader } from '@/components/admin/AdminParts';
import { StatusPill } from '@/components/admin/AdminList';
import { ChatThread } from '@/components/chat/ChatThread';
import { adminGet, dateTime } from '@/lib/admin-data';
import { type ChatConversation, personName } from '@/lib/comms';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Live Chat Conversation' };

/** One live chat conversation: real-time thread, assignment and closing. */
export default async function LiveChatConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [c, { me }] = await Promise.all([adminGet<ChatConversation>(`/admin/chats/${encodeURIComponent(id)}`), getAppContext()]);
  if (!c) notFound();
  const path = `/admin/comms/chats/${c.id}`;
  return (
    <>
      <AdminHeader section="Communications Center" parent={{ label: 'Live Chat', href: '/admin/comms' }} page={c.subject} title={c.subject} description={`Started ${dateTime(c.createdAt)} by ${personName(c.customer)}`} />
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'minmax(0, 2fr) minmax(260px, 1fr)' }}>
        <Panel title="Conversation">
          <ChatThread conversationId={c.id} staff initial={c.messages ?? []} closed={c.status === 'CLOSED'} customerLabel={personName(c.customer)} />
        </Panel>
        <Panel title="Details" flushHead>
          <KeyValue label="Status" value={<StatusPill tone={c.status === 'OPEN' ? 'green' : 'slate'}>{c.status.toLowerCase()}</StatusPill>} />
          <KeyValue label="Customer" value={c.customer ? <a href={`/admin/users/${c.customer.id}`} style={{ color: 'var(--blue)' }}>{personName(c.customer)}</a> : '—'} />
          <KeyValue label="Email" value={c.customer?.email ?? '—'} />
          <KeyValue label="Agent" value={c.assignedTo ? (c.assignedTo === me?.id ? 'You' : 'Another agent') : 'Unassigned'} />
          <KeyValue label="Last activity" value={dateTime(c.lastAt)} />
          {c.status === 'OPEN' && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
              {c.assignedTo !== me?.id && (
                <ActionButton path={`/admin/chats/${c.id}/assign`} body={{}} size="sm" revalidate={[path]} successMessage="Assigned to you.">
                  Assign to me
                </ActionButton>
              )}
              {c.assignedTo && (
                <ActionButton path={`/admin/chats/${c.id}/assign`} body={{ userId: null }} size="sm" variant="secondary" revalidate={[path]} successMessage="Returned to the queue.">
                  Unassign
                </ActionButton>
              )}
              <ActionButton path={`/admin/chats/${c.id}/close`} size="sm" variant="secondary" confirm="Close this conversation? The customer can start a new one." revalidate={[path, '/admin/comms']} successMessage="Conversation closed.">
                Close
              </ActionButton>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
