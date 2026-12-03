import { BadRequestException, ForbiddenException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createVerify } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';

type SnsEnvelope = {
  Type: 'SubscriptionConfirmation' | 'Notification' | 'UnsubscribeConfirmation';
  MessageId: string;
  TopicArn: string;
  Message: string;
  Timestamp: string;
  SignatureVersion: '1' | '2';
  Signature: string;
  SigningCertURL: string;
  Subject?: string;
  Token?: string;
  SubscribeURL?: string;
};

type SesEvent = {
  notificationType?: string;
  eventType?: string;
  bounce?: { bounceType?: string; bouncedRecipients?: { emailAddress: string; diagnosticCode?: string }[] };
  complaint?: { complainedRecipients?: { emailAddress: string }[]; complaintFeedbackType?: string };
  delivery?: { recipients?: string[] };
  mail?: { messageId?: string };
};

const SNS_HOST = /^sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?$/;
const MAX_AGE_MS = 60 * 60_000;

/**
 * Amazon SES bounce and complaint feedback through Amazon SNS (HTTPS
 * subscription). Every message is verified against the SNS signing
 * certificate and the configured topic. Permanent bounces and complaints
 * suppress the address for all email; delivery events update the stored
 * delivery status. Nothing is trusted from the message until it verifies.
 */
@Injectable()
export class SesFeedbackService {
  private readonly log = new Logger(SesFeedbackService.name);
  private readonly certs = new Map<string, string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private topics() {
    return (this.config.get<string>('SES_SNS_TOPIC_ARN') ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async receive(raw: string) {
    const topics = this.topics();
    if (!topics.length) throw new ServiceUnavailableException({ code: 'SES_FEEDBACK_NOT_CONFIGURED', message: 'SES feedback is not configured.' });
    let msg: SnsEnvelope;
    try {
      msg = JSON.parse(raw) as SnsEnvelope;
    } catch {
      throw new BadRequestException({ code: 'INVALID_MESSAGE', message: 'Not an SNS message.' });
    }
    if (!msg || typeof msg !== 'object' || !topics.includes(msg.TopicArn)) throw new ForbiddenException({ code: 'TOPIC_NOT_ALLOWED', message: 'Unknown topic.' });
    await this.verify(msg);

    if (msg.Type === 'SubscriptionConfirmation') {
      const url = this.awsUrl(msg.SubscribeURL);
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new ServiceUnavailableException({ code: 'SUBSCRIBE_FAILED', message: `SNS subscription confirmation failed (${res.status}).` });
      await this.audit.record({ actorUserId: null, actorRole: 'system', action: 'comms.ses.subscription_confirmed', targetType: 'sns_topic', targetId: null, afterState: { topic: msg.TopicArn } });
      return { confirmed: true };
    }
    if (msg.Type !== 'Notification') return { ignored: true };

    let event: SesEvent;
    try {
      event = JSON.parse(msg.Message) as SesEvent;
    } catch {
      return { ignored: true };
    }
    const kind = (event.notificationType ?? event.eventType ?? '').toLowerCase();
    const messageId = event.mail?.messageId ?? null;
    if (kind === 'bounce') {
      const permanent = event.bounce?.bounceType === 'Permanent';
      const recipients = (event.bounce?.bouncedRecipients ?? []).map((r) => r.emailAddress);
      if (permanent) for (const email of recipients) await this.suppress(email, 'BOUNCE', msg.MessageId);
      if (messageId) await this.prisma.notificationDelivery.updateMany({ where: { providerMessageId: messageId }, data: { status: 'BOUNCED' } });
      return { bounce: true, permanent, recipients: recipients.length };
    }
    if (kind === 'complaint') {
      const recipients = (event.complaint?.complainedRecipients ?? []).map((r) => r.emailAddress);
      for (const email of recipients) await this.suppress(email, 'COMPLAINT', msg.MessageId);
      return { complaint: true, recipients: recipients.length };
    }
    if (kind === 'delivery') {
      if (messageId) await this.prisma.notificationDelivery.updateMany({ where: { providerMessageId: messageId, status: { in: ['QUEUED', 'SENT'] } }, data: { status: 'DELIVERED' } });
      return { delivery: true };
    }
    return { ignored: true };
  }

  private async suppress(raw: string, reason: 'BOUNCE' | 'COMPLAINT', snsMessageId: string) {
    const email = String(raw ?? '')
      .trim()
      .toLowerCase()
      .slice(0, 320);
    if (!email.includes('@')) return;
    const existing = await this.prisma.emailSuppression.findUnique({ where: { email } });
    if (existing?.scope === 'ALL') return;
    // Bounces and complaints stop all email to the address (not only marketing).
    await this.prisma.emailSuppression.upsert({
      where: { email },
      create: { email, scope: 'ALL', reason, source: 'ses' },
      update: { scope: 'ALL', reason, source: 'ses' },
    });
    await this.prisma.newsletterSubscriber.updateMany({ where: { email, status: { not: 'UNSUBSCRIBED' } }, data: { status: 'UNSUBSCRIBED', unsubscribedAt: new Date() } });
    await this.audit.record({ actorUserId: null, actorRole: 'system', action: `comms.suppression.${reason.toLowerCase()}`, targetType: 'email_suppression', targetId: null, afterState: { email, snsMessageId } });
  }

  private awsUrl(raw: string | undefined) {
    let url: URL;
    try {
      url = new URL(String(raw));
    } catch {
      throw new BadRequestException({ code: 'INVALID_URL', message: 'Invalid SNS URL.' });
    }
    if (url.protocol !== 'https:' || !SNS_HOST.test(url.hostname)) throw new BadRequestException({ code: 'INVALID_URL', message: 'SNS URLs must be on an amazonaws.com SNS host.' });
    return url.toString();
  }

  /** SNS message signature (versions 1 and 2) over the canonical string. */
  private async verify(msg: SnsEnvelope) {
    const age = Date.now() - Date.parse(msg.Timestamp);
    if (!Number.isFinite(age) || age > MAX_AGE_MS || age < -5 * 60_000) throw new ForbiddenException({ code: 'MESSAGE_EXPIRED', message: 'Stale SNS message.' });
    const certUrl = this.awsUrl(msg.SigningCertURL);
    if (!new URL(certUrl).pathname.endsWith('.pem')) throw new BadRequestException({ code: 'INVALID_URL', message: 'Invalid signing certificate URL.' });
    const fields =
      msg.Type === 'Notification'
        ? ['Message', 'MessageId', ...(msg.Subject !== undefined ? ['Subject'] : []), 'Timestamp', 'TopicArn', 'Type']
        : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
    const canonical = fields.map((f) => `${f}\n${String((msg as unknown as Record<string, unknown>)[f] ?? '')}\n`).join('');
    const pem = await this.cert(certUrl);
    const verifier = createVerify(msg.SignatureVersion === '2' ? 'RSA-SHA256' : 'RSA-SHA1');
    verifier.update(canonical, 'utf8');
    let ok = false;
    try {
      ok = verifier.verify(pem, String(msg.Signature ?? ''), 'base64');
    } catch {
      ok = false;
    }
    if (!ok) {
      this.log.warn(`Rejected SNS message ${String(msg.MessageId).slice(0, 80)}: bad signature`);
      throw new ForbiddenException({ code: 'INVALID_SIGNATURE', message: 'Invalid SNS signature.' });
    }
  }

  private async cert(url: string) {
    const cached = this.certs.get(url);
    if (cached) return cached;
    const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    const pem = res.ok ? await res.text() : '';
    if (!pem.includes('-----BEGIN')) throw new ServiceUnavailableException({ code: 'CERT_UNAVAILABLE', message: 'SNS signing certificate unavailable.' });
    if (this.certs.size > 20) this.certs.clear();
    this.certs.set(url, pem);
    return pem;
  }
}
