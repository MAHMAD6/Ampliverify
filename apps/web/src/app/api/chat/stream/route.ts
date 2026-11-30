import { apiSend } from '@/lib/api';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

/**
 * Live chat relay: opens the API's authenticated WebSocket on the server with
 * a single-use ticket issued to the signed-in user, subscribes to one
 * conversation (the API checks access on subscribe) and streams its messages
 * to the browser as server-sent events. The bearer token never reaches the
 * browser.
 */
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get('c') ?? '';
  if (!UUID.test(id)) return new Response('Bad request', { status: 400 });
  const t = await apiSend<{ ticket: string }>('POST', '/user/chats/ticket');
  if (!t.ok) return new Response('Unauthorized', { status: t.reason === 'unauthenticated' ? 401 : 503 });

  const enc = new TextEncoder();
  let ws: WebSocket | null = null;
  let ping: ReturnType<typeof setInterval> | null = null;
  const cleanup = () => {
    if (ping) clearInterval(ping);
    ping = null;
    try {
      ws?.close();
    } catch {}
    ws = null;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const emit = (event: string, data: unknown) => {
        try {
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          cleanup();
        }
      };
      const end = () => {
        cleanup();
        try {
          controller.close();
        } catch {}
      };
      ws = new WebSocket(`${API_URL.replace(/^http/, 'ws')}/api/v1/ws/chat?ticket=${encodeURIComponent(t.data.ticket)}`);
      ws.onopen = () => ws?.send(JSON.stringify({ type: 'subscribe', conversationId: id }));
      ws.onmessage = (e) => {
        let m: { type?: string; message?: unknown; code?: string };
        try {
          m = JSON.parse(String(e.data));
        } catch {
          return;
        }
        if (m.type === 'subscribed') emit('ready', { conversationId: id });
        else if (m.type === 'message') emit('message', m.message);
        else if (m.type === 'error') {
          emit('failure', { code: m.code });
          end();
        }
      };
      ws.onerror = () => end();
      ws.onclose = () => end();
      // Keeps proxies from closing an idle stream and the API socket alive.
      ping = setInterval(() => {
        emit('ping', {});
        if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping' }));
      }, 25_000);
      req.signal.addEventListener('abort', end);
    },
    cancel: cleanup,
  });

  return new Response(stream, { headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache, no-transform', 'x-accel-buffering': 'no' } });
}
