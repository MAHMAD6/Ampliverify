import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AnnouncementStatus, Prisma, SuppressionScope, TemplatePurpose } from '@prisma/client';
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { EmailService } from '../notifications/email.service';
import { RequestMeta } from '../common/types/request-meta.type';

export const COMMS_MANAGE = 'comms.manage';
export const COMMS_APPROVE = 'comms.approve';
const SEND_QUEUE = 'comms.campaign.send';
const BATCH = 200;

export type TemplateInput = { key: string; name: string; purpose: TemplatePurpose; subject: string; body: string };
export type AnnouncementInput = { title: string; body: string; audience?: string; tone?: string; startsAt?: string | null; endsAt?: string | null };

const norm = (email: string) => email.trim().toLowerCase();
const fill = (text: string, vars: Record<string, string>) => text.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k: string) => vars[k] ?? m);

/**
 * Communications Center (V12 WP5; Business Rules §9). Promotional email goes
 * only to the consented list (confirmed newsletter subscribers), through an
 * approved marketing template and an independently approved campaign whose
 * audience is counted when it is requested; every recipient is checked
 * against the suppression list at send time and suppressed addresses are
 * recorded, never sent (AT-059). Each message carries a signed one-click
 * unsubscribe link. Announcements are in-app notices with a time window.
 */
@Injectable()
export class CommunicationsService implements OnModuleInit {
  private readonly log = new Logger(CommunicationsService.name);
  private readonly fallbackSecret = randomBytes(32).toString('hex');

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.jobs.register(SEND_QUEUE, async (p) => this.sendCampaign(String(p.campaignId)));
  }

  private get webUrl() {
    return (this.config.get<string>('WEB_URL') ?? (this.config.get<string>('CORS_ORIGINS') ?? 'http://localhost:3000').split(',')[0]).replace(/\/$/, '');
  }

  private get secret() {
    return this.config.get<string>('UNSUBSCRIBE_SECRET') || this.config.get<string>('INTEGRATION_ENCRYPTION_KEY') || this.fallbackSecret;
  }

  private sign(email: string) {
    return createHmac('sha256', this.secret).update(`unsubscribe:${norm(email)}`).digest('base64url');
  }

  unsubscribeLink(email: string) {
    return `${this.webUrl}/unsubscribe?e=${Buffer.from(norm(email)).toString('base64url')}&s=${this.sign(email)}`;
  }

  // ── Suppression ─────────────────────────────────────────────────────────

  async isSuppressed(email: string, purpose: TemplatePurpose) {
    const row = await this.prisma.emailSuppression.findUnique({ where: { email: norm(email) } });
    return !!row && (row.scope === 'ALL' || purpose === 'MARKETING');
  }

  /** One-click unsubscribe from marketing email (signed link, no sign-in). */
  async unsubscribe(encodedEmail: string, signature: string) {
    let email: string;
    try {
      email = norm(Buffer.from(encodedEmail, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestException({ code: 'LINK_INVALID', message: 'This unsubscribe link is invalid.' });
    }
    const expected = Buffer.from(this.sign(email));
    const given = Buffer.from(signature);
    if (!email.includes('@') || expected.length !== given.length || !timingSafeEqual(expected, given)) throw new BadRequestException({ code: 'LINK_INVALID', message: 'This unsubscribe link is invalid.' });
    const existing = await this.prisma.emailSuppression.findUnique({ where: { email } });
    if (!existing) await this.prisma.emailSuppression.create({ data: { email, scope: 'MARKETING', reason: 'UNSUBSCRIBED', source: 'unsubscribe_link' } });
    await this.prisma.newsletterSubscriber.updateMany({ where: { email, status: { not: 'UNSUBSCRIBED' } }, data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() } });
    return { unsubscribed: true };
  }

  async suppressions(actorId: string, q?: string) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    return this.prisma.emailSuppression.findMany({ where: q ? { email: { contains: q, mode: 'insensitive' } } : {}, orderBy: { createdAt: 'desc' }, take: 500 });
  }

  async addSuppression(actorId: string, input: { email: string; scope: SuppressionScope; reason: string; note?: string | null }, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    const email = norm(input.email);
    const row = await this.prisma.emailSuppression.upsert({ where: { email }, create: { email, scope: input.scope, reason: input.reason, note: input.note ?? null, source: 'admin', createdBy: actorId }, update: { scope: input.scope, reason: input.reason, note: input.note ?? null, createdBy: actorId } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'comms.suppression.add', targetType: 'email_suppression', targetId: row.id, afterState: { scope: row.scope, reason: row.reason }, requestMeta: meta });
    return row;
  }

  /** Removing a suppression needs a reason; complaints stay suppressed for marketing. */
  async removeSuppression(actorId: string, id: string, reason: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    const row = await this.prisma.emailSuppression.findUnique({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'SUPPRESSION_NOT_FOUND', message: 'Suppression not found.' });
    if (row.reason === 'COMPLAINT' || row.reason === 'UNSUBSCRIBED') throw new ForbiddenException({ code: 'SUPPRESSION_LOCKED', message: 'Unsubscribes and complaints can only be lifted by the person opting in again.' });
    await this.prisma.emailSuppression.delete({ where: { id } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'comms.suppression.remove', targetType: 'email_suppression', targetId: id, beforeState: { email: row.email, scope: row.scope, reason: row.reason }, reason, requestMeta: meta });
    return { id, removed: true };
  }

  // ── Templates ───────────────────────────────────────────────────────────

  async templates(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    return this.prisma.messageTemplate.findMany({ orderBy: [{ key: 'asc' }, { version: 'desc' }], take: 500 });
  }

  async requestTemplate(actorId: string, input: TemplateInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    const key = input.key.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-_.]{1,60}$/.test(key)) throw new BadRequestException({ code: 'KEY_INVALID', message: 'Use lowercase letters, numbers, dots, dashes or underscores.' });
    if (input.purpose === 'MARKETING' && !/\{\{\s*unsubscribeUrl\s*\}\}/.test(input.body)) throw new BadRequestException({ code: 'UNSUBSCRIBE_REQUIRED', message: 'Marketing templates must include {{unsubscribeUrl}}.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`template:${key}`}))`;
      const last = await tx.messageTemplate.findFirst({ where: { key }, orderBy: { version: 'desc' } });
      if (last && last.purpose !== input.purpose) throw new ConflictException({ code: 'PURPOSE_MISMATCH', message: 'A template key keeps its purpose across versions.' });
      const t = await tx.messageTemplate.create({ data: { key, version: (last?.version ?? 0) + 1, name: input.name.trim(), purpose: input.purpose, subject: input.subject.trim(), body: input.body, requestedBy: actorId } });
      await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'comms.template.request', targetType: 'message_template', targetId: t.id, afterState: { key, version: t.version, purpose: t.purpose }, requestMeta: meta }, tx);
      return t;
    });
  }

  async decideTemplate(actorId: string, id: string, approve: boolean, note: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_APPROVE);
    const t = await this.prisma.messageTemplate.findUnique({ where: { id } });
    if (!t) throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: 'Template not found.' });
    if (t.requestedBy === actorId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must approve this template.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`template:${t.key}`}))`;
      // One approved version per key (unique index): retire the current one first; a failed decision rolls this back.
      if (approve) await tx.messageTemplate.updateMany({ where: { key: t.key, status: 'APPROVED', id: { not: id } }, data: { status: 'RETIRED' } });
      const moved = await tx.messageTemplate.updateMany({ where: { id, status: 'PENDING_APPROVAL' }, data: { status: approve ? 'APPROVED' : 'REJECTED', reviewedBy: actorId, reviewedAt: new Date(), decisionNote: note.trim() } });
      if (moved.count !== 1) throw new ConflictException({ code: 'TEMPLATE_NOT_PENDING', message: 'This template has already been decided.' });
      await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: approve ? 'comms.template.approve' : 'comms.template.reject', targetType: 'message_template', targetId: id, reason: note, requestMeta: meta }, tx);
      return tx.messageTemplate.findUniqueOrThrow({ where: { id } });
    });
  }

  // ── Campaigns ───────────────────────────────────────────────────────────

  private audienceWhere(): Prisma.NewsletterSubscriberWhereInput {
    return { status: 'SUBSCRIBED' };
  }

  async campaigns(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    return this.prisma.emailCampaign.findMany({ orderBy: { createdAt: 'desc' }, take: 200, include: { template: { select: { key: true, version: true, name: true, subject: true } } } });
  }

  async createCampaign(actorId: string, input: { name: string; templateId: string; audience: string }, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    if (input.audience !== 'NEWSLETTER') throw new BadRequestException({ code: 'AUDIENCE_NOT_CONSENTED', message: 'Marketing email can only go to the consented newsletter list.' });
    const t = await this.prisma.messageTemplate.findUnique({ where: { id: input.templateId } });
    if (!t || t.status !== 'APPROVED' || t.purpose !== 'MARKETING') throw new BadRequestException({ code: 'TEMPLATE_NOT_APPROVED', message: 'Choose an approved marketing template.' });
    const [subscribed, suppressed] = await Promise.all([
      this.prisma.newsletterSubscriber.count({ where: this.audienceWhere() }),
      this.prisma.$queryRaw<{ n: bigint }[]>`SELECT count(*)::bigint AS n FROM newsletter_subscribers s JOIN email_suppressions x ON x.email = s.email WHERE s.status = 'SUBSCRIBED'`,
    ]);
    const proof = { source: 'newsletter_subscribers', filter: 'status = SUBSCRIBED (double opt-in confirmed)', subscribed, suppressedAtRequest: Number(suppressed[0]?.n ?? 0), countedAt: new Date().toISOString() };
    const c = await this.prisma.emailCampaign.create({ data: { name: input.name.trim(), templateId: t.id, audience: 'NEWSLETTER', audienceCount: subscribed, audienceProof: proof, requestedBy: actorId } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'comms.campaign.request', targetType: 'email_campaign', targetId: c.id, afterState: proof, requestMeta: meta });
    return c;
  }

  async decideCampaign(actorId: string, id: string, approve: boolean, note: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_APPROVE);
    const c = await this.prisma.emailCampaign.findUnique({ where: { id } });
    if (!c) throw new NotFoundException({ code: 'CAMPAIGN_NOT_FOUND', message: 'Campaign not found.' });
    if (c.requestedBy === actorId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must approve this campaign.' });
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.emailCampaign.updateMany({ where: { id, status: 'PENDING_APPROVAL' }, data: { status: approve ? 'APPROVED' : 'REJECTED', reviewedBy: actorId, reviewedAt: new Date(), decisionNote: note.trim() } });
      if (moved.count !== 1) throw new ConflictException({ code: 'CAMPAIGN_NOT_PENDING', message: 'This campaign has already been decided.' });
      await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: approve ? 'comms.campaign.approve' : 'comms.campaign.reject', targetType: 'email_campaign', targetId: id, reason: note, requestMeta: meta }, tx);
      if (approve) await this.jobs.enqueue(SEND_QUEUE, { campaignId: id }, { jobKey: `campaign:${id}` }, tx);
    });
    return this.prisma.emailCampaign.findUniqueOrThrow({ where: { id } });
  }

  async cancelCampaign(actorId: string, id: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    const moved = await this.prisma.emailCampaign.updateMany({ where: { id, status: { in: ['PENDING_APPROVAL', 'APPROVED', 'SENDING'] } }, data: { status: 'CANCELLED', completedAt: new Date() } });
    if (moved.count !== 1) throw new ConflictException({ code: 'CAMPAIGN_NOT_CANCELLABLE', message: 'This campaign can no longer be cancelled.' });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'comms.campaign.cancel', targetType: 'email_campaign', targetId: id, requestMeta: meta });
    return { id, cancelled: true };
  }

  /** Sends an approved campaign in batches; safe to re-run (recipients are unique per campaign). */
  async sendCampaign(id: string) {
    const c = await this.prisma.emailCampaign.findUnique({ where: { id }, include: { template: true } });
    if (!c || !['APPROVED', 'SENDING'].includes(c.status)) return;
    await this.prisma.emailCampaign.updateMany({ where: { id, status: 'APPROVED' }, data: { status: 'SENDING', startedAt: new Date() } });
    const subscribers = await this.prisma.newsletterSubscriber.findMany({ where: this.audienceWhere(), select: { email: true } });
    await this.prisma.campaignRecipient.createMany({ data: subscribers.map((s) => ({ campaignId: id, email: norm(s.email) })), skipDuplicates: true });
    for (;;) {
      const current = await this.prisma.emailCampaign.findUnique({ where: { id }, select: { status: true } });
      if (current?.status !== 'SENDING') return; // cancelled
      const batch = await this.prisma.campaignRecipient.findMany({ where: { campaignId: id, status: 'PENDING' }, take: BATCH });
      if (!batch.length) break;
      const suppressed = new Map((await this.prisma.emailSuppression.findMany({ where: { email: { in: batch.map((b) => b.email) } } })).map((s) => [s.email.toLowerCase(), s]));
      for (const r of batch) {
        if (suppressed.has(r.email.toLowerCase())) {
          await this.prisma.campaignRecipient.update({ where: { id: r.id }, data: { status: 'SUPPRESSED', error: suppressed.get(r.email.toLowerCase())!.reason } });
          continue;
        }
        const vars = { unsubscribeUrl: this.unsubscribeLink(r.email), email: r.email };
        try {
          if (!this.email.configured) throw new Error('Email is not configured.');
          const out = await this.email.send({ to: r.email, subject: fill(c.template.subject, vars), text: fill(c.template.body, vars) });
          await this.prisma.campaignRecipient.update({ where: { id: r.id }, data: { status: 'SENT', providerMessageId: out.id, sentAt: new Date() } });
        } catch (e) {
          await this.prisma.campaignRecipient.update({ where: { id: r.id }, data: { status: 'FAILED', error: (e as Error).message.slice(0, 500) } });
        }
      }
    }
    const counts = await this.prisma.campaignRecipient.groupBy({ by: ['status'], where: { campaignId: id }, _count: true });
    const n = (s: string) => counts.find((x) => x.status === s)?._count ?? 0;
    await this.prisma.emailCampaign.updateMany({ where: { id, status: 'SENDING' }, data: { status: 'SENT', completedAt: new Date(), sentCount: n('SENT'), suppressedCount: n('SUPPRESSED'), failedCount: n('FAILED') } });
    await this.audit.record({ actorUserId: c.reviewedBy ?? c.requestedBy, actorRole: 'system', action: 'comms.campaign.sent', targetType: 'email_campaign', targetId: id, afterState: { sent: n('SENT'), suppressed: n('SUPPRESSED'), failed: n('FAILED') } });
  }

  /** Delivery report: campaign recipients and notification email deliveries by status. */
  async deliveryReport(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    const since = new Date(Date.now() - 30 * 86_400_000);
    const [campaigns, notifications, suppressions] = await Promise.all([
      this.prisma.campaignRecipient.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: true }),
      this.prisma.notificationDelivery.groupBy({ by: ['status'], where: { attemptedAt: { gte: since } }, _count: true }),
      this.prisma.emailSuppression.groupBy({ by: ['reason'], _count: true }),
    ]);
    return {
      since,
      emailConfigured: this.email.configured,
      campaigns: campaigns.map((c) => ({ status: c.status, count: c._count })),
      notifications: notifications.map((c) => ({ status: c.status, count: c._count })),
      suppressions: suppressions.map((s) => ({ reason: s.reason, count: s._count })),
    };
  }

  // ── Announcements ──────────────────────────────────────────────────────

  async announcements(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    return this.prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  }

  private announcementData(input: AnnouncementInput) {
    const audience = input.audience ?? 'ALL';
    const tone = input.tone ?? 'INFO';
    if (!['ALL', 'CUSTOMERS', 'SELLERS'].includes(audience)) throw new BadRequestException({ code: 'AUDIENCE_INVALID', message: 'Choose who sees this announcement.' });
    if (!['INFO', 'WARNING', 'MAINTENANCE'].includes(tone)) throw new BadRequestException({ code: 'TONE_INVALID', message: 'Choose a type.' });
    const startsAt = input.startsAt ? new Date(input.startsAt) : new Date();
    const endsAt = input.endsAt ? new Date(input.endsAt) : null;
    if (endsAt && endsAt <= startsAt) throw new BadRequestException({ code: 'WINDOW_INVALID', message: 'The end must be after the start.' });
    return { title: input.title.trim(), body: input.body.trim(), audience, tone, startsAt, endsAt };
  }

  async createAnnouncement(actorId: string, input: AnnouncementInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    const a = await this.prisma.announcement.create({ data: { ...this.announcementData(input), createdBy: actorId } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'comms.announcement.create', targetType: 'announcement', targetId: a.id, requestMeta: meta });
    return a;
  }

  async setAnnouncementStatus(actorId: string, id: string, status: AnnouncementStatus, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, COMMS_MANAGE);
    const a = await this.prisma.announcement.findUnique({ where: { id } });
    if (!a) throw new NotFoundException({ code: 'ANNOUNCEMENT_NOT_FOUND', message: 'Announcement not found.' });
    const out = await this.prisma.announcement.update({ where: { id }, data: { status, ...(status === 'PUBLISHED' ? { publishedBy: actorId, publishedAt: new Date() } : {}) } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: `comms.announcement.${status.toLowerCase()}`, targetType: 'announcement', targetId: id, beforeState: { status: a.status }, requestMeta: meta });
    return out;
  }

  /** Announcements visible to a signed-in user now. */
  async activeAnnouncements(userId: string) {
    const now = new Date();
    const seller = !!(await this.prisma.sellerProfile.findUnique({ where: { userId }, select: { userId: true } }));
    return this.prisma.announcement.findMany({
      where: { status: 'PUBLISHED', startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }], audience: { in: seller ? ['ALL', 'SELLERS', 'CUSTOMERS'] : ['ALL', 'CUSTOMERS'] } },
      orderBy: { startsAt: 'desc' },
      take: 5,
      select: { id: true, title: true, body: true, tone: true, startsAt: true, endsAt: true },
    });
  }
}
