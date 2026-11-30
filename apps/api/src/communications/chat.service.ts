import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ChatMessage, ChatStatus } from '@prisma/client';
import { randomBytes } from 'crypto';
import { EventEmitter } from 'events';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';

export const CHAT_PERMISSION = 'support.chat';
const TICKET_TTL_MS = 60_000;
const MAX_BODY = 4000;

export type ChatActor = { userId: string; staff: boolean };

/**
 * Live chat (V12 WP5; Business Rules §9). A conversation belongs to one
 * customer; only that customer and support staff holding `support.chat` can
 * read it or post to it, on every request and every WebSocket message
 * (AT-061). Messages are persisted before they are delivered (AT-060).
 * WebSocket connections authenticate with a single-use ticket issued to a
 * signed-in user over the authenticated API.
 */
@Injectable()
export class ChatService {
  readonly events = new EventEmitter();
  private readonly tickets = new Map<string, { userId: string; expires: number }>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {
    this.events.setMaxListeners(0);
  }

  async actor(userId: string): Promise<ChatActor> {
    return { userId, staff: await this.rbac.hasPermission(userId, CHAT_PERMISSION) };
  }

  issueTicket(userId: string) {
    const now = Date.now();
    for (const [k, v] of this.tickets) if (v.expires < now) this.tickets.delete(k);
    const ticket = randomBytes(32).toString('base64url');
    this.tickets.set(ticket, { userId, expires: now + TICKET_TTL_MS });
    return { ticket, expiresAt: new Date(now + TICKET_TTL_MS) };
  }

  /** Single use: a ticket is removed when redeemed. */
  redeemTicket(ticket: string | null) {
    if (!ticket) return null;
    const t = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!t || t.expires < Date.now()) return null;
    return t.userId;
  }

  /** The conversation, if this actor may read it; otherwise not found (no existence leak). */
  async readable(actor: ChatActor, id: string) {
    const c = await this.prisma.chatConversation.findUnique({ where: { id } });
    if (!c || (!actor.staff && c.customerId !== actor.userId)) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found.' });
    return c;
  }

  // ── Customer ────────────────────────────────────────────────────────────

  async start(userId: string, subject: string, body: string) {
    const open = await this.prisma.chatConversation.count({ where: { customerId: userId, status: 'OPEN' } });
    if (open >= 3) throw new ConflictException({ code: 'TOO_MANY_OPEN_CHATS', message: 'You already have open conversations. Continue one of them.' });
    const c = await this.prisma.chatConversation.create({ data: { customerId: userId, subject: subject.trim().slice(0, 200) } });
    await this.post({ userId, staff: false }, c.id, body);
    return this.conversation({ userId, staff: false }, c.id);
  }

  mine(userId: string) {
    return this.prisma.chatConversation.findMany({ where: { customerId: userId }, orderBy: { lastAt: 'desc' }, take: 50 });
  }

  // ── Shared ──────────────────────────────────────────────────────────────

  async conversation(actor: ChatActor, id: string) {
    const c = await this.readable(actor, id);
    const messages = await this.prisma.chatMessage.findMany({ where: { conversationId: id }, orderBy: { createdAt: 'asc' }, take: 500 });
    return { ...c, messages: messages.map((m) => this.view(m)) };
  }

  view(m: ChatMessage) {
    return { id: m.id, conversationId: m.conversationId, isStaff: m.isStaff, senderId: m.senderId, body: m.body, createdAt: m.createdAt };
  }

  /** Persists a message, then delivers it to connected participants. */
  async post(actor: ChatActor, id: string, body: string) {
    const text = body.trim();
    if (!text || text.length > MAX_BODY) throw new ConflictException({ code: 'MESSAGE_INVALID', message: `Messages must be 1–${MAX_BODY} characters.` });
    const c = await this.readable(actor, id);
    if (c.status === 'CLOSED') throw new ConflictException({ code: 'CONVERSATION_CLOSED', message: 'This conversation is closed.' });
    const staff = actor.staff && c.customerId !== actor.userId;
    const m = await this.prisma.$transaction(async (tx) => {
      const msg = await tx.chatMessage.create({ data: { conversationId: id, senderId: actor.userId, isStaff: staff, body: text } });
      await tx.chatConversation.update({ where: { id }, data: { lastAt: msg.createdAt, ...(staff && !c.assignedTo ? { assignedTo: actor.userId } : {}) } });
      return msg;
    });
    const view = this.view(m);
    this.events.emit(`conversation:${id}`, view);
    this.events.emit('inbox', { conversationId: id, customerId: c.customerId });
    return view;
  }

  // ── Staff ───────────────────────────────────────────────────────────────

  private async staff(userId: string) {
    await this.rbac.assertGlobalPermission(userId, CHAT_PERMISSION);
    return { userId, staff: true } as ChatActor;
  }

  async inbox(userId: string, status?: string) {
    await this.staff(userId);
    const where = status === 'mine' ? { assignedTo: userId, status: 'OPEN' as ChatStatus } : status === 'CLOSED' ? { status: 'CLOSED' as ChatStatus } : status === 'unassigned' ? { status: 'OPEN' as ChatStatus, assignedTo: null } : { status: 'OPEN' as ChatStatus };
    const rows = await this.prisma.chatConversation.findMany({ where, orderBy: { lastAt: 'desc' }, take: 200, include: { _count: { select: { messages: true } } } });
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.customerId, r.assignedTo].filter((x): x is string => !!x)))] } }, select: { id: true, email: true, displayName: true } })).map((u) => [u.id, u]));
    return rows.map((r) => ({ ...r, customer: people.get(r.customerId) ?? null, assignee: r.assignedTo ? people.get(r.assignedTo) ?? null : null }));
  }

  async staffConversation(userId: string, id: string) {
    const actor = await this.staff(userId);
    const c = await this.conversation(actor, id);
    const customer = await this.prisma.user.findUnique({ where: { id: c.customerId }, select: { id: true, email: true, displayName: true } });
    return { ...c, customer };
  }

  /** Direct message: an agent opens a conversation with one customer. */
  async staffStart(userId: string, customerId: string, subject: string, body: string) {
    const actor = await this.staff(userId);
    if (customerId === userId) throw new ConflictException({ code: 'CUSTOMER_INVALID', message: 'Choose a customer other than yourself.' });
    const customer = await this.prisma.user.findUnique({ where: { id: customerId }, select: { id: true } });
    if (!customer) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
    const c = await this.prisma.chatConversation.create({ data: { customerId, subject: subject.trim().slice(0, 200), assignedTo: userId } });
    await this.audit.record({ actorUserId: userId, actorRole: 'admin', action: 'chat.direct_message', targetType: 'chat_conversation', targetId: c.id, afterState: { customerId } });
    await this.post(actor, c.id, body);
    return this.staffConversation(userId, c.id);
  }

  async staffPost(userId: string, id: string, body: string) {
    return this.post(await this.staff(userId), id, body);
  }

  async assign(userId: string, id: string, assignee: string | null) {
    await this.staff(userId);
    if (assignee && !(await this.rbac.hasPermission(assignee, CHAT_PERMISSION))) throw new ForbiddenException({ code: 'ASSIGNEE_NOT_AGENT', message: 'Assign the conversation to a support agent.' });
    await this.readable({ userId, staff: true }, id);
    const c = await this.prisma.chatConversation.update({ where: { id }, data: { assignedTo: assignee } });
    await this.audit.record({ actorUserId: userId, actorRole: 'admin', action: 'chat.assign', targetType: 'chat_conversation', targetId: id, afterState: { assignedTo: assignee } });
    return c;
  }

  async close(actor: ChatActor, id: string) {
    await this.readable(actor, id);
    const moved = await this.prisma.chatConversation.updateMany({ where: { id, status: 'OPEN' }, data: { status: 'CLOSED', closedAt: new Date() } });
    if (moved.count !== 1) throw new ConflictException({ code: 'CONVERSATION_CLOSED', message: 'This conversation is already closed.' });
    this.events.emit(`conversation:${id}`, { type: 'closed', conversationId: id });
    return { id, closed: true };
  }
}
