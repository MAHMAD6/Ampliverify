import { createSign, generateKeyPairSync } from 'crypto';
import { EmailService, SuppressedRecipientError } from '../../src/notifications/email.service';
import { startApp } from './app-harness';

/**
 * SES bounce and complaint feedback over SNS (AT-058 delivery status):
 * only signed messages from the configured topic are accepted; permanent
 * bounces and complaints stop all email to the address.
 */
describe('SES feedback', () => {
  let h: Awaited<ReturnType<typeof startApp>>;
  const TOPIC = 'arn:aws:sns:eu-central-1:123456789012:ampliverify-ses';
  const CERT_URL = 'https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-test.pem';
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const realFetch = global.fetch;
  let subscribed = 0;
  let n = 0;

  const sign = (msg: Record<string, string>) => {
    const fields = msg.Type === 'Notification' ? ['Message', 'MessageId', ...(msg.Subject !== undefined ? ['Subject'] : []), 'Timestamp', 'TopicArn', 'Type'] : ['Message', 'MessageId', 'SubscribeURL', 'Timestamp', 'Token', 'TopicArn', 'Type'];
    const s = createSign('RSA-SHA256');
    s.update(fields.map((f) => `${f}\n${msg[f]}\n`).join(''), 'utf8');
    return { ...msg, SignatureVersion: '2', SigningCertURL: CERT_URL, Signature: s.sign(privateKey, 'base64') };
  };
  const notification = (event: unknown, topic = TOPIC) => sign({ Type: 'Notification', MessageId: `m-${++n}`, TopicArn: topic, Message: JSON.stringify(event), Timestamp: new Date().toISOString() });
  const post = (body: unknown) => h.api().post('/api/v1/webhooks/ses').set('content-type', 'text/plain; charset=UTF-8').send(JSON.stringify(body));

  beforeAll(async () => {
    jest.spyOn(global, 'fetch').mockImplementation(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === CERT_URL) return new Response(publicKey.export({ type: 'spki', format: 'pem' }).toString(), { status: 200 });
      if (url.startsWith('https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription')) {
        subscribed++;
        return new Response('<ConfirmSubscriptionResponse/>', { status: 200 });
      }
      return realFetch(input, init);
    });
    h = await startApp({ SES_SNS_TOPIC_ARN: TOPIC });
  });
  afterAll(async () => {
    jest.restoreAllMocks();
    await h?.close();
  });

  it('confirms the subscription only for a signed message from the configured topic', async () => {
    const confirm = sign({ Type: 'SubscriptionConfirmation', MessageId: 'sub-1', TopicArn: TOPIC, Message: 'confirm', SubscribeURL: 'https://sns.eu-central-1.amazonaws.com/?Action=ConfirmSubscription&Token=abc', Token: 'abc', Timestamp: new Date().toISOString() });
    await post({ ...confirm, SubscribeURL: 'https://evil.example/?x' }).expect(403); // signature no longer matches
    await post(confirm).expect(200);
    expect(subscribed).toBe(1);
    await post({ ...confirm, SubscribeURL: 'https://evil.example/', Signature: confirm.Signature }).expect(403);
  });

  it('suppresses permanent bounces and complaints, and ignores forged or foreign messages', async () => {
    const bounced = `bounce-${Date.now()}@example.test`;
    const soft = `soft-${Date.now()}@example.test`;
    const complained = `complaint-${Date.now()}@example.test`;
    const forged = notification({ notificationType: 'Bounce', bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'victim@example.test' }] } });
    await post({ ...forged, Message: JSON.stringify({ notificationType: 'Bounce', bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'other@example.test' }] } }) }).expect(403);
    await post(notification({ notificationType: 'Bounce', bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: 'x@example.test' }] } }, 'arn:aws:sns:eu-central-1:999:other')).expect(403);
    const stale = sign({ Type: 'Notification', MessageId: 'old', TopicArn: TOPIC, Message: '{}', Timestamp: new Date(Date.now() - 2 * 3_600_000).toISOString() });
    await post(stale).expect(403);

    await post(notification({ notificationType: 'Bounce', bounce: { bounceType: 'Permanent', bouncedRecipients: [{ emailAddress: bounced.toUpperCase() }] }, mail: { messageId: 'ses-1' } })).expect(200);
    await post(notification({ notificationType: 'Bounce', bounce: { bounceType: 'Transient', bouncedRecipients: [{ emailAddress: soft }] } })).expect(200);
    await post(notification({ eventType: 'Complaint', complaint: { complainedRecipients: [{ emailAddress: complained }] } })).expect(200);

    expect(await h.prisma.emailSuppression.findUnique({ where: { email: bounced } })).toMatchObject({ scope: 'ALL', reason: 'BOUNCE', source: 'ses' });
    expect(await h.prisma.emailSuppression.findUnique({ where: { email: complained } })).toMatchObject({ scope: 'ALL', reason: 'COMPLAINT' });
    expect(await h.prisma.emailSuppression.findUnique({ where: { email: soft } })).toBeNull();
    expect(await h.prisma.emailSuppression.findUnique({ where: { email: 'other@example.test' } })).toBeNull();

    // Transactional email is no longer sent to a suppressed address.
    await expect(h.app.get(EmailService).send({ to: bounced, subject: 'Hello', text: 'Body' })).rejects.toBeInstanceOf(SuppressedRecipientError);
    await expect(h.app.get(EmailService).send({ to: soft, subject: 'Hello', text: 'Body' })).resolves.toEqual({ id: null });
  });
});
