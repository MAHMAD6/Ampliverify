import { notFound } from 'next/navigation';
import { PageHeader, Panel } from '@/components/ui';
import { ActionButton } from '@/components/ui/actions';
import { ChatThread } from '@/components/chat/ChatThread';
import { appCrumbs } from '@/lib/nav';
import { apiGet } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { ChatConversation } from '@/lib/comms';

export const metadata = { title: 'Live Chat' };

/** One of the customer's live chat conversations (the API returns 404 for anyone else's). */
export default async function CustomerChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const res = await apiGet<ChatConversation>(`/user/chats/${encodeURIComponent(id)}`, { auth: true });
  if (!res.ok) notFound();
  const c = res.data;
  return (
    <>
      <PageHeader
        title={c.subject}
        description={`Started ${formatDateTime(c.createdAt)}`}
        crumbs={appCrumbs({ label: 'Help & Support', href: '/app/help' }, { label: 'Live Chat', href: '/app/help/chat' }, { label: c.subject })}
        actions={
          c.status === 'OPEN' ? (
            <ActionButton path={`/user/chats/${c.id}/close`} variant="secondary" size="sm" confirm="End this conversation?" revalidate={[`/app/help/chat/${c.id}`]} successMessage="Conversation closed.">
              End chat
            </ActionButton>
          ) : undefined
        }
      />
      <Panel title="Conversation">
        <ChatThread conversationId={c.id} staff={false} initial={c.messages ?? []} closed={c.status === 'CLOSED'} customerLabel="You" />
      </Panel>
    </>
  );
}
