'use client';

import { useRouter } from 'next/navigation';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button, Textarea } from '@/components/ui';
import { apiAction } from '@/lib/actions';
import type { ChatMessage } from '@/lib/comms';

const time = (iso: string) => new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/**
 * A live chat thread. New messages arrive over /api/chat/stream (a server-side
 * relay of the API's authenticated WebSocket); sending goes through the API,
 * which stores the message before delivering it to everyone subscribed.
 */
export function ChatThread({ conversationId, staff, initial, closed: initiallyClosed, customerLabel = 'Customer' }: { conversationId: string; staff: boolean; initial: ChatMessage[]; closed: boolean; customerLabel?: string }) {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>(initial);
  const [closed, setClosed] = useState(initiallyClosed);
  const [live, setLive] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const base = staff ? `/admin/chats/${conversationId}` : `/user/chats/${conversationId}`;

  const add = (m: ChatMessage) => setMessages((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));

  useEffect(() => {
    if (closed) return;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let es: EventSource | null = null;
    let stopped = false;
    const open = () => {
      es = new EventSource(`/api/chat/stream?c=${encodeURIComponent(conversationId)}`);
      es.addEventListener('ready', () => setLive(true));
      es.addEventListener('message', (e) => {
        const m = JSON.parse((e as MessageEvent).data) as ChatMessage & { type?: string };
        if (m.type === 'closed') {
          setClosed(true);
          return;
        }
        add(m);
      });
      es.addEventListener('failure', () => {
        setLive(false);
        es?.close();
      });
      es.onerror = () => {
        setLive(false);
        es?.close();
        // Reconnect and catch up on anything missed while disconnected.
        if (!stopped) retry = setTimeout(() => (router.refresh(), open()), 5000);
      };
    };
    open();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
      es?.close();
    };
  }, [conversationId, closed, router]);

  useEffect(() => setMessages((list) => [...list, ...initial.filter((m) => !list.some((x) => x.id === m.id))].sort((a, b) => a.createdAt.localeCompare(b.createdAt))), [initial]);
  useEffect(() => bottom.current?.scrollIntoView({ block: 'nearest' }), [messages.length]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body || sending) return;
    setSending(true);
    const r = await apiAction<ChatMessage>('POST', `${base}/messages`, { body });
    setSending(false);
    if (!r.ok) return void toast.error(r.message);
    add(r.data);
    setText('');
  }

  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <small style={{ color: live ? 'var(--green, #15803d)' : 'var(--muted)' }} aria-live="polite">
        {closed ? 'This conversation is closed.' : live ? '● Live' : 'Connecting…'}
      </small>
      <div style={{ display: 'grid', gap: 10, maxHeight: 520, overflowY: 'auto', paddingRight: 4 }}>
        {messages.map((m) => {
          const fromAgent = m.isStaff;
          const mine = staff ? fromAgent : !fromAgent;
          return (
            <div key={m.id} style={{ justifySelf: mine ? 'end' : 'start', maxWidth: '80%', border: '1px solid var(--line)', borderRadius: 12, padding: '8px 12px', background: fromAgent ? 'var(--blue-50)' : 'var(--surface, #fff)' }}>
              <small style={{ color: 'var(--muted)' }}>
                <b style={{ color: 'var(--heading)' }}>{fromAgent ? 'AmpliVerify support' : customerLabel}</b> · {time(m.createdAt)}
              </small>
              <p style={{ whiteSpace: 'pre-wrap', margin: '4px 0 0', fontSize: 14 }}>{m.body}</p>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      {!closed && (
        <form onSubmit={send} style={{ display: 'grid', gap: 8 }}>
          <Textarea
            aria-label="Message"
            rows={3}
            maxLength={4000}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) void send(e);
            }}
            placeholder="Write a message. Enter sends, Shift+Enter adds a line."
          />
          <div>
            <Button type="submit" disabled={sending || !text.trim()}>
              {sending ? 'Sending…' : 'Send'}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
