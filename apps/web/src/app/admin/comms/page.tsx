import { CircleDot, Inbox, MessagesSquare, UserCheck } from 'lucide-react';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { type ChatConversation, personName } from '@/lib/comms';
import { AutoRefresh } from '@/components/ui/actions';

export const metadata = { title: 'Live Chat' };

/**
 * Live Chat inbox (V12 Communications Center). Conversations are read from
 * the API; only agents holding support.chat see them, and every message is
 * stored before it is delivered.
 */
export default async function LiveChatInboxPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'open', q } = await searchParams;
  const status = tab === 'open' ? undefined : tab;
  const data = await adminGet<ChatConversation[]>(`/admin/chats${status ? `?status=${encodeURIComponent(status)}` : ''}`);
  const all = data ?? [];
  const rows = all.filter((c) => matchesQ(q, c.subject, c.customer?.email, c.customer?.displayName));
  return (
    <AdminList
      section="Communications Center"
      title="Live Chat"
      description="Customer conversations with support agents. Open one to reply in real time."
      about={{ title: 'Who can see a conversation?', text: 'Only the customer who started it and agents with the live chat permission. Each request and each real-time subscription is checked; messages are stored before delivery, so nothing is lost if a connection drops.' }}
      metrics={[
        { label: tab === 'CLOSED' ? 'Closed conversations' : 'Conversations in view', icon: <MessagesSquare size={24} />, tone: 'blue', value: data ? all.length : undefined },
        { label: 'Unassigned', icon: <CircleDot size={24} />, tone: 'amber', value: data && tab !== 'CLOSED' ? all.filter((c) => !c.assignedTo).length : undefined },
        { label: 'Assigned', icon: <UserCheck size={24} />, tone: 'green', value: data && tab !== 'CLOSED' ? all.filter((c) => c.assignedTo).length : undefined },
      ]}
      tabs={[
        { key: 'open', label: 'Open' },
        { key: 'unassigned', label: 'Unassigned' },
        { key: 'mine', label: 'Assigned to me' },
        { key: 'CLOSED', label: 'Closed' },
      ]}
      activeTab={tab}
      basePath="/admin/comms"
      search="Search by subject or customer..."
      liveFilters={{ q }}
      columns={['Conversation', 'Customer', 'Agent', 'Messages', 'Last activity', 'Status']}
      rows={rows.map((c) => [
        <a key="s" href={`/admin/comms/chats/${c.id}`} style={{ color: 'var(--blue)', fontWeight: 600 }}>
          {c.subject}
        </a>,
        <small key="c">{personName(c.customer)}</small>,
        <small key="a">{c.assignee ? personName(c.assignee) : <span style={{ color: 'var(--muted)' }}>Unassigned</span>}</small>,
        c._count?.messages ?? '—',
        <small key="l">{dateTime(c.lastAt)}</small>,
        <StatusPill key="st" tone={c.status === 'OPEN' ? 'green' : 'slate'}>
          {c.status.toLowerCase()}
        </StatusPill>,
      ])}
      empty={{ icon: <Inbox size={40} />, title: data ? 'No conversations here' : 'Live chat unavailable', text: data ? 'New customer conversations appear here.' : 'Your account cannot read live chat, or the API is unavailable.' }}
      footnote="Assignments and direct messages are audited. Chat history cannot be deleted."
    >
      <AutoRefresh active={tab !== 'CLOSED'} seconds={15} />
    </AdminList>
  );
}
