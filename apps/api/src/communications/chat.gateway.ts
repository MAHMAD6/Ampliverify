import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { IncomingMessage, Server } from 'http';
import type { Duplex } from 'stream';
import { WebSocket, WebSocketServer } from 'ws';
import { ChatActor, ChatService } from './chat.service';

export const CHAT_WS_PATH = '/api/v1/ws/chat';
const MAX_SUBSCRIPTIONS = 20;
const MAX_MESSAGES_PER_MINUTE = 30;

type Inbound = { type: 'subscribe'; conversationId: string } | { type: 'unsubscribe'; conversationId: string } | { type: 'send'; conversationId: string; body: string; ref?: string } | { type: 'ping' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Authenticated WebSocket for live chat (AT-060, AT-061). The upgrade needs
 * a single-use ticket from POST /user/chats/ticket; every subscribe and send
 * re-checks that the user may read that conversation, so a socket can never
 * receive another customer's transcript.
 */
@Injectable()
export class ChatGateway implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(ChatGateway.name);
  private wss: WebSocketServer | null = null;
  private server: Server | null = null;
  private readonly onUpgrade = (req: IncomingMessage, socket: Duplex, head: Buffer) => void this.upgrade(req, socket, head);

  constructor(
    private readonly adapter: HttpAdapterHost,
    private readonly chat: ChatService,
  ) {}

  onApplicationBootstrap() {
    const server = this.adapter.httpAdapter?.getHttpServer() as Server | undefined;
    if (!server) return;
    this.server = server;
    this.wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
    server.on('upgrade', this.onUpgrade);
  }

  onModuleDestroy() {
    this.server?.off('upgrade', this.onUpgrade);
    for (const c of this.wss?.clients ?? []) c.terminate();
    this.wss?.close();
  }

  private async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer) {
    const url = new URL(req.url ?? '/', 'http://internal');
    if (url.pathname !== CHAT_WS_PATH || !this.wss) return; // not ours
    const userId = this.chat.redeemTicket(url.searchParams.get('ticket'));
    if (!userId) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const actor = await this.chat.actor(userId);
    this.wss.handleUpgrade(req, socket, head, (ws) => this.connection(ws, actor));
  }

  private connection(ws: WebSocket, actor: ChatActor) {
    const subs = new Map<string, (m: unknown) => void>();
    let windowStart = Date.now();
    let sent = 0;
    const reply = (data: unknown) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(data));
    const drop = () => {
      for (const [id, fn] of subs) this.chat.events.off(`conversation:${id}`, fn);
      subs.clear();
    };
    ws.on('close', drop);
    ws.on('error', drop);
    ws.on('message', async (raw) => {
      let msg: Inbound;
      try {
        msg = JSON.parse(raw.toString()) as Inbound;
      } catch {
        return reply({ type: 'error', code: 'BAD_MESSAGE' });
      }
      try {
        if (msg.type === 'ping') return reply({ type: 'pong' });
        if (!('conversationId' in msg) || !UUID.test(String(msg.conversationId))) return reply({ type: 'error', code: 'BAD_MESSAGE' });
        const id = msg.conversationId;
        if (msg.type === 'subscribe') {
          if (subs.has(id)) return reply({ type: 'subscribed', conversationId: id });
          if (subs.size >= MAX_SUBSCRIPTIONS) return reply({ type: 'error', code: 'TOO_MANY_SUBSCRIPTIONS' });
          await this.chat.readable(actor, id);
          const fn = (m: unknown) => reply({ type: 'message', message: m });
          subs.set(id, fn);
          this.chat.events.on(`conversation:${id}`, fn);
          return reply({ type: 'subscribed', conversationId: id });
        }
        if (msg.type === 'unsubscribe') {
          const fn = subs.get(id);
          if (fn) this.chat.events.off(`conversation:${id}`, fn);
          subs.delete(id);
          return reply({ type: 'unsubscribed', conversationId: id });
        }
        if (msg.type === 'send') {
          if (Date.now() - windowStart > 60_000) (windowStart = Date.now()), (sent = 0);
          if (++sent > MAX_MESSAGES_PER_MINUTE) return reply({ type: 'error', code: 'RATE_LIMITED', ref: msg.ref });
          const m = await this.chat.post(actor, id, String(msg.body ?? ''));
          return reply({ type: 'ack', ref: msg.ref, message: m });
        }
        return reply({ type: 'error', code: 'BAD_MESSAGE' });
      } catch (e) {
        const code = (e as { response?: { code?: string } }).response?.code ?? 'ERROR';
        if (code === 'ERROR') this.log.warn(`Chat socket error: ${(e as Error).message}`);
        return reply({ type: 'error', code, ref: 'ref' in msg ? msg.ref : undefined });
      }
    });
    reply({ type: 'ready', staff: actor.staff });
  }
}
