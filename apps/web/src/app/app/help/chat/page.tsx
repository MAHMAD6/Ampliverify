import Link from 'next/link';
import { MessagesSquare } from 'lucide-react';
import { Badge, EmptyState, Field, Grid, Input, PageHeader, Panel, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { appCrumbs } from '@/lib/nav';
import { apiGet } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { ChatConversation } from '@/lib/comms';

export const metadata = { title: 'Live Chat' };

/** Customer live chat: start a conversation with support and see past ones. */
export default async function CustomerChatListPage() {
  const res = await apiGet<ChatConversation[]>('/user/chats', { auth: true });
  const chats = res.ok ? res.data : [];
  const open = chats.filter((c) => c.status === 'OPEN').length;
  return (
    <>
      <PageHeader title="Live Chat" description="Chat with AmpliVerify support. Conversations are private to you and our support team." crumbs={appCrumbs({ label: 'Help & Support', href: '/app/help' }, { label: 'Live Chat' })} />
      <Grid cols={2}>
        <Panel title="Start a conversation" description={open >= 3 ? 'You have three open conversations. Continue one of them.' : 'An agent replies here; you can leave and come back.'} flushHead>
          {open < 3 && (
            <ApiForm path="/user/chats" submitLabel="Start Chat" resetOnSuccess successMessage="Conversation started." redirectTo="/app/help/chat/{id}">
              <Field label="Subject" htmlFor="ch-subject">
                <Input id="ch-subject" name="subject" required minLength={2} maxLength={200} />
              </Field>
              <Field label="Message" htmlFor="ch-message">
                <Textarea id="ch-message" name="message" rows={4} required maxLength={4000} />
              </Field>
            </ApiForm>
          )}
        </Panel>
        <Panel title="Your conversations" flushHead>
          {chats.length ? (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
              {chats.map((c) => (
                <li key={c.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 14 }}>
                  <span>
                    <Link href={`/app/help/chat/${c.id}`} style={{ color: 'var(--blue)' }}>
                      {c.subject}
                    </Link>
                    <small style={{ display: 'block', color: 'var(--muted)' }}>{formatDateTime(c.lastAt)}</small>
                  </span>
                  <span>
                    <Badge tone={c.status === 'OPEN' ? 'blue' : 'green'}>{c.status === 'OPEN' ? 'Open' : 'Closed'}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState compact icon={<MessagesSquare size={22} />} title={res.ok ? 'No conversations yet' : 'Live chat unavailable'} description={res.ok ? 'Start one to talk with support.' : 'Please try again shortly.'} />
          )}
        </Panel>
      </Grid>
    </>
  );
}
