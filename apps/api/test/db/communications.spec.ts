import { createHash, randomUUID } from 'crypto';
import type { AddressInfo } from 'net';
import { WebSocket } from 'ws';
import { startApp, TestUser } from './app-harness';
import { grantGlobal } from './helpers';
import { CommunicationsService } from '../../src/communications/communications.service';

/**
 * Communications Center (WP5): consent-only campaigns approved by a second
 * administrator with suppression checked per recipient at send time (AT-059),
 * authenticated live chat that never leaks another customer's transcript
 * (AT-060, AT-061) and ticket escalation into a marketplace dispute that holds
 * the seller's earnings (AT-062).
 */
describe('Communications', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  let adminA: TestUser;
  let adminB: TestUser;
  let customer: TestUser;
  let other: TestUser;
  const auth = (u: TestUser) => ({ authorization: u.bearer });
  const tag = randomUUID().slice(0, 8);
  const subscriber = (email: string) => h.prisma.newsletterSubscriber.create({ data: { email, status: 'SUBSCRIBED', tokenHash: createHash('sha256').update(email).digest('hex'), confirmedAt: new Date() } });

  beforeAll(async () => {
    h = await startApp({ UNSUBSCRIBE_SECRET: 'test-unsubscribe-secret' });
    adminA = await h.provision('comms-admin-a');
    adminB = await h.provision('comms-admin-b');
    await grantGlobal(h.prisma, adminA.id, 'SUPER_ADMIN');
    await grantGlobal(h.prisma, adminB.id, 'SUPER_ADMIN');
    customer = await h.provision('comms-customer');
    other = await h.provision('comms-other');
  });
  afterAll(async () => {
    // Shared test database: leave no live campaign or subscriber behind for other specs.
    await h?.prisma.emailCampaign.updateMany({ where: { status: { in: ['PENDING_APPROVAL', 'APPROVED', 'SENDING'] } }, data: { status: 'CANCELLED' } });
    await h?.prisma.newsletterSubscriber.updateMany({ where: { email: { endsWith: `@${tag}.test` } }, data: { status: 'UNSUBSCRIBED' } });
    await h?.close();
  });

  it('sends approved campaigns only to consenting, unsuppressed subscribers (AT-059)', async () => {
    const ok = `ok@${tag}.test`;
    const bounced = `bounced@${tag}.test`;
    await subscriber(ok);
    await subscriber(bounced);
    await h.prisma.newsletterSubscriber.create({ data: { email: `pending@${tag}.test`, status: 'PENDING', tokenHash: createHash('sha256').update(`pending${tag}`).digest('hex') } });
    await h.api().get('/api/v1/admin/comms/templates').set(auth(customer)).expect(403);

    const template = (body: string) => h.api().post('/api/v1/admin/comms/templates').set(auth(adminA)).send({ key: `news-${tag}`, name: 'Monthly news', purpose: 'MARKETING', subject: 'News for {{email}}', body });
    expect((await template('Hello, here is our news.').expect(400)).body.error.code).toBe('UNSUBSCRIBE_REQUIRED');
    const t = (await template('Hello. Unsubscribe: {{unsubscribeUrl}}').expect(201)).body.data;
    const decideTemplate = (by: TestUser) => h.api().post(`/api/v1/admin/comms/templates/${t.id}/decision`).set(auth(by)).send({ approve: true, note: 'Copy reviewed' });
    expect((await decideTemplate(adminA).expect(403)).body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');
    await decideTemplate(adminB).expect(201);

    const campaign = (audience: string) => h.api().post('/api/v1/admin/comms/campaigns').set(auth(adminA)).send({ name: `November news ${tag}`, templateId: t.id, audience });
    await campaign('ALL_USERS').expect(400);
    const c = (await campaign('NEWSLETTER').expect(201)).body.data;
    expect(c.status).toBe('PENDING_APPROVAL');
    expect(c.audienceProof).toMatchObject({ source: 'newsletter_subscribers' });

    // Suppressed after the request: the send still checks each recipient.
    await h.api().post('/api/v1/admin/comms/suppressions').set(auth(adminA)).send({ email: bounced.toUpperCase(), scope: 'ALL', reason: 'BOUNCE' }).expect(201);
    const decideCampaign = (by: TestUser) => h.api().post(`/api/v1/admin/comms/campaigns/${c.id}/decision`).set(auth(by)).send({ approve: true, note: 'Audience and copy approved' });
    expect((await decideCampaign(adminA).expect(403)).body.error.code).toBe('SELF_APPROVAL_NOT_ALLOWED');
    await decideCampaign(adminB).expect(201);
    await decideCampaign(adminB).expect(409);
    await h.jobs.drain(['comms.campaign.send']);

    const recipients = await h.prisma.campaignRecipient.findMany({ where: { campaignId: c.id, email: { endsWith: `@${tag}.test` } } });
    const status = Object.fromEntries(recipients.map((r) => [r.email, r.status]));
    expect(status).toEqual({ [ok]: 'SENT', [bounced]: 'SUPPRESSED' });
    expect((await h.prisma.emailCampaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('SENT');
    await expect(h.prisma.campaignRecipient.deleteMany({ where: { campaignId: c.id } })).rejects.toThrow();
  });

  it('unsubscribes only through a correctly signed link', async () => {
    const email = `leaver@${tag}.test`;
    await subscriber(email);
    const link = new URL(h.app.get(CommunicationsService).unsubscribeLink(email));
    const e = link.searchParams.get('e')!;
    const s = link.searchParams.get('s')!;
    expect((await h.api().post('/api/v1/public/email/unsubscribe').send({ e, s: s.slice(0, -2) + 'xx' }).expect(400)).body.error.code).toBe('LINK_INVALID');
    expect((await h.api().post('/api/v1/public/email/unsubscribe').send({ e: Buffer.from(`ok@${tag}.test`).toString('base64url'), s }).expect(400)).body.error.code).toBe('LINK_INVALID');
    await h.api().post('/api/v1/public/email/unsubscribe').send({ e, s }).expect(201);
    expect((await h.prisma.newsletterSubscriber.findUniqueOrThrow({ where: { email } })).status).toBe('UNSUBSCRIBED');
    const row = await h.prisma.emailSuppression.findUniqueOrThrow({ where: { email } });
    expect(row.reason).toBe('UNSUBSCRIBED');
    expect((await h.api().delete(`/api/v1/admin/comms/suppressions/${row.id}`).set(auth(adminA)).send({ reason: 'Customer asked by phone' }).expect(403)).body.error.code).toBe('SUPPRESSION_LOCKED');
  });

  it('keeps chat transcripts private to the customer and agents (AT-060, AT-061)', async () => {
    const chat = (await h.api().post('/api/v1/user/chats').set(auth(customer)).send({ subject: 'Billing question', message: 'Hi, I was charged twice.' }).expect(201)).body.data;
    await h.api().get(`/api/v1/user/chats/${chat.id}`).set(auth(other)).expect(404);
    await h.api().post(`/api/v1/user/chats/${chat.id}/messages`).set(auth(other)).send({ body: 'Let me in' }).expect(404);
    await h.api().get('/api/v1/admin/chats').set(auth(customer)).expect(403);
    expect((await h.api().get(`/api/v1/admin/chats/${chat.id}`).set(auth(adminA)).expect(200)).body.data.messages).toHaveLength(1);

    const server = h.app.getHttpServer();
    if (!server.listening) await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    const connect = async (u: TestUser | null) => {
      const ticket = u ? (await h.api().post('/api/v1/user/chats/ticket').set(auth(u)).expect(201)).body.data.ticket : 'bogus';
      const ws = new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws/chat?ticket=${encodeURIComponent(ticket)}`);
      const inbox: Record<string, unknown>[] = [];
      ws.on('message', (raw) => inbox.push(JSON.parse(raw.toString())));
      await new Promise<void>((resolve, reject) => {
        ws.once('error', reject);
        ws.once('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
        ws.once('open', () => resolve());
      });
      const next = async (type: string) => {
        for (let i = 0; i < 100; i++) {
          const at = inbox.findIndex((m) => m.type === type);
          if (at >= 0) return inbox.splice(at, 1)[0];
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error(`no ${type} message`);
      };
      return { ws, inbox, next, send: (m: unknown) => ws.send(JSON.stringify(m)) };
    };

    await expect(connect(null)).rejects.toThrow('HTTP 401');
    const mine = await connect(customer);
    const intruder = await connect(other);
    const agent = await connect(adminA);
    await mine.next('ready');
    expect((await agent.next('ready')).staff).toBe(true);

    intruder.send({ type: 'subscribe', conversationId: chat.id });
    expect((await intruder.next('error')).code).toBe('CONVERSATION_NOT_FOUND');
    intruder.send({ type: 'send', conversationId: chat.id, body: 'spoofed', ref: 'x' });
    expect((await intruder.next('error')).code).toBe('CONVERSATION_NOT_FOUND');

    mine.send({ type: 'subscribe', conversationId: chat.id });
    agent.send({ type: 'subscribe', conversationId: chat.id });
    await mine.next('subscribed');
    await agent.next('subscribed');
    agent.send({ type: 'send', conversationId: chat.id, body: 'Refund issued for the duplicate charge.', ref: 'a1' });
    expect(((await agent.next('ack')).message as { body: string }).body).toBe('Refund issued for the duplicate charge.');
    expect(((await mine.next('message')).message as { body: string }).body).toBe('Refund issued for the duplicate charge.');
    await new Promise((r) => setTimeout(r, 100));
    expect(intruder.inbox.filter((m) => m.type === 'message')).toHaveLength(0);

    // Persisted before delivery; history is append-only.
    const stored = await h.prisma.chatMessage.findMany({ where: { conversationId: chat.id } });
    expect(stored).toHaveLength(2);
    await expect(h.prisma.chatMessage.deleteMany({ where: { conversationId: chat.id } })).rejects.toThrow();
    for (const c of [mine, intruder, agent]) c.ws.close();
  });

  it('lets agents open a direct conversation that only that customer sees', async () => {
    const send = (by: TestUser, userId: string) => h.api().post('/api/v1/admin/chats').set(auth(by)).send({ userId, subject: 'About your listing', message: 'Please update the traffic proof.' });
    await send(customer, other.id).expect(403);
    const dm = (await send(adminA, customer.id).expect(201)).body.data;
    expect(dm).toMatchObject({ customerId: customer.id, assignedTo: adminA.id });
    expect(dm.messages[0]).toMatchObject({ isStaff: true });
    expect((await h.api().get('/api/v1/user/chats').set(auth(customer)).expect(200)).body.data.map((c: { id: string }) => c.id)).toContain(dm.id);
    await h.api().get(`/api/v1/user/chats/${dm.id}`).set(auth(other)).expect(404);
    await h.api().post(`/api/v1/user/chats/${dm.id}/messages`).set(auth(customer)).send({ body: 'Done, thanks.' }).expect(201);
    expect(await h.prisma.auditLog.count({ where: { eventType: 'chat.direct_message', targetId: dm.id } })).toBe(1);
  });

  it('escalates a ticket into a dispute that holds the seller earnings (AT-062)', async () => {
    const buyer = await h.onboard('comms-buyer');
    const seller = await h.onboard('comms-seller');
    await h.prisma.sellerProfile.create({ data: { userId: seller.user.id, displayName: 'Escalation seller', payoutsEnabled: true, stripeAccountId: `acct_${seller.user.id.slice(0, 8)}`, payoutStatus: 'APPROVED', status: 'ACTIVE' } });
    const listing = await h.prisma.marketplaceListing.create({ data: { sellerId: seller.user.id, workspaceId: seller.workspaceId, title: 'Disputed site', assetType: 'WEBSITE', summary: 's', description: 'd', askingPriceMinor: 9000n } });
    const order = await h.prisma.marketplaceOrder.create({ data: { buyerId: buyer.user.id, sellerId: seller.user.id, listingId: listing.id, amountMinor: 9000n, platformFeeMinor: 900n, currency: 'USD', status: 'PAID', paidAt: new Date(), licenseAcceptedAt: new Date() } });
    const past = new Date(Date.now() - 1000);
    await h.prisma.sellerLedgerEntry.createMany({
      data: [
        { sellerId: seller.user.id, type: 'SALE', amountMinor: 9000n, currency: 'USD', orderId: order.id, idempotencyKey: `sale:${order.id}`, availableAt: past },
        { sellerId: seller.user.id, type: 'PLATFORM_FEE', amountMinor: -900n, currency: 'USD', orderId: order.id, idempotencyKey: `fee:${order.id}`, availableAt: past },
      ],
    });
    const balance = async () => (await h.api().get('/api/v1/user/marketplace/finances/balance').set(auth(seller.user)).expect(200)).body.data.balances.find((b: { currency: string }) => b.currency === 'USD');
    expect(await balance()).toMatchObject({ availableMinor: 8100, pendingMinor: 0 });

    const ticket = await h.prisma.supportTicket.create({ data: { workspaceId: buyer.workspaceId, userId: buyer.user.id, subject: 'Site not transferred', category: 'GENERAL' } });
    const escalate = (orderId: string) => h.api().post(`/api/v1/admin/support-tickets/${ticket.id}/escalate`).set(auth(adminA)).send({ orderId, reason: 'Asset not delivered', details: 'Buyer reports the domain was never transferred.' });
    await h.api().post(`/api/v1/admin/support-tickets/${ticket.id}/escalate`).set(auth(customer)).send({ orderId: order.id, reason: 'Asset not delivered', details: 'Buyer reports the domain was never transferred.' }).expect(403);
    expect((await escalate(randomUUID()).expect(400)).body.error.code).toBe('ORDER_NOT_LINKED');
    const out = (await escalate(order.id).expect(201)).body.data;
    expect(out.status).toBe('UNDER_REVIEW');
    expect((await escalate(order.id).expect(409)).body.error.code).toBe('CASE_ALREADY_OPEN');

    expect(await balance()).toMatchObject({ availableMinor: 0, pendingMinor: 8100 });
    expect((await h.prisma.supportTicket.findUniqueOrThrow({ where: { id: ticket.id } })).status).toBe('IN_PROGRESS');
    expect(await h.prisma.auditLog.count({ where: { eventType: 'admin.support.escalate', targetId: ticket.id } })).toBe(1);
  });
});
