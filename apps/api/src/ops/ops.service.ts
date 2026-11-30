import { BadRequestException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BackupStatus, BudgetMode, DrillOutcome, Prisma } from '@prisma/client';
import { createHash, timingSafeEqual } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { AuthenticatedActor } from '../common/types/actor.type';
import { RequestMeta } from '../common/types/request-meta.type';
import { assertStepUp } from '../common/utils/step-up';
import { monthStart, ProviderBudgetService } from './provider-budget.service';
import { ContentStorageService } from '../storage/content-storage.service';

export const OPS_MANAGE = 'ops.manage';
const READ = 'system.read';
export const BUDGET_PROVIDERS = ['openai', 'dataforseo', 'google', 'pagespeed'] as const;

export type BackupReport = { kind: string; status: BackupStatus; startedAt: string; finishedAt: string; sizeBytes?: number | null; checksum?: string | null; location?: string | null; error?: string | null; host?: string | null };
export type DrillInput = { backupRunId?: string | null; environment: string; startedAt: string; restoredAt: string; rpoMinutes: number; rtoMinutes: number; outcome: DrillOutcome; checks: string; evidenceUrl?: string | null };
export type BudgetInput = { provider: string; capMinor?: number | null; currency?: string | null; capUnits?: number | null; mode: BudgetMode; note: string };

const minutes = (env: string | undefined) => {
  const n = Number(env);
  return env && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
};

/**
 * Operations (Super Admin V12 WP6): backup runs reported by the backup job,
 * recovery drills with measured RPO/RTO (AT-064), provider spending caps
 * (AT-066) and fraud and abuse signals drawn from existing records.
 */
@Injectable()
export class OpsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
    private readonly budgets: ProviderBudgetService,
    private readonly storage: ContentStorageService,
  ) {}

  /** Agreed recovery objectives; unset means not yet agreed (open decision). */
  private targets() {
    return { rpoMinutes: minutes(this.config.get<string>('OPS_RPO_MINUTES')), rtoMinutes: minutes(this.config.get<string>('OPS_RTO_MINUTES')) };
  }

  // ── Backups ─────────────────────────────────────────────────────────────

  /** Called by the backup job with BACKUP_REPORT_SECRET; fails closed when it is not configured. */
  async reportBackup(secret: string | undefined, input: BackupReport) {
    const expected = this.config.get<string>('BACKUP_REPORT_SECRET');
    if (!expected) throw new ServiceUnavailableException({ code: 'BACKUP_REPORTING_DISABLED', message: 'Backup reporting is not configured.' });
    const a = createHash('sha256').update(expected).digest();
    const b = createHash('sha256').update(secret ?? '').digest();
    if (!timingSafeEqual(a, b)) throw new UnauthorizedException({ code: 'INVALID_SECRET', message: 'Invalid backup report secret.' });
    const startedAt = new Date(input.startedAt);
    const finishedAt = new Date(input.finishedAt);
    if (Number.isNaN(startedAt.getTime()) || Number.isNaN(finishedAt.getTime()) || finishedAt < startedAt) throw new BadRequestException({ code: 'TIMES_INVALID', message: 'finishedAt must be after startedAt.' });
    const run = await this.prisma.backupRun.create({
      data: { kind: input.kind, status: input.status, startedAt, finishedAt, sizeBytes: input.sizeBytes != null ? BigInt(input.sizeBytes) : null, checksum: input.checksum ?? null, location: input.location ?? null, error: input.error?.slice(0, 2000) ?? null, host: input.host ?? null },
    });
    return { id: run.id };
  }

  async backups(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, READ);
    const [runs, drills, lastOk] = await Promise.all([
      this.prisma.backupRun.findMany({ orderBy: { finishedAt: 'desc' }, take: 100 }),
      this.prisma.recoveryDrill.findMany({ orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.backupRun.groupBy({ by: ['kind'], where: { status: 'SUCCEEDED' }, _max: { finishedAt: true } }),
    ]);
    const targets = this.targets();
    const now = Date.now();
    const kinds = lastOk.map((k) => {
      const at = k._max.finishedAt;
      const ageMinutes = at ? Math.floor((now - at.getTime()) / 60_000) : null;
      return { kind: k.kind, lastSuccessAt: at, ageMinutes, withinRpo: targets.rpoMinutes && ageMinutes !== null ? ageMinutes <= targets.rpoMinutes : null };
    });
    return {
      targets,
      reportingConfigured: !!this.config.get<string>('BACKUP_REPORT_SECRET'),
      kinds,
      runs: runs.map((r) => ({ ...r, sizeBytes: r.sizeBytes?.toString() ?? null })),
      drills: drills.map((d) => ({ ...d, meetsTargets: targets.rpoMinutes && targets.rtoMinutes ? d.outcome === 'PASSED' && d.rpoMinutes <= targets.rpoMinutes && d.rtoMinutes <= targets.rtoMinutes : null })),
    };
  }

  async recordDrill(actor: AuthenticatedActor, input: DrillInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, OPS_MANAGE);
    assertStepUp(actor);
    if (/^prod/i.test(input.environment.trim())) throw new BadRequestException({ code: 'ENVIRONMENT_INVALID', message: 'Recovery drills restore into staging or another non-production environment.' });
    const startedAt = new Date(input.startedAt);
    const restoredAt = new Date(input.restoredAt);
    if (Number.isNaN(startedAt.getTime()) || Number.isNaN(restoredAt.getTime()) || restoredAt < startedAt) throw new BadRequestException({ code: 'TIMES_INVALID', message: 'The restore must finish after it started.' });
    if (input.backupRunId && !(await this.prisma.backupRun.findUnique({ where: { id: input.backupRunId } }))) throw new NotFoundException({ code: 'BACKUP_NOT_FOUND', message: 'Backup not found.' });
    const d = await this.prisma.recoveryDrill.create({
      data: { backupRunId: input.backupRunId ?? null, environment: input.environment.trim(), startedAt, restoredAt, rpoMinutes: input.rpoMinutes, rtoMinutes: input.rtoMinutes, outcome: input.outcome, checks: input.checks.trim(), evidenceUrl: input.evidenceUrl ?? null, recordedBy: actor.userId },
    });
    await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'ops.recovery_drill.record', targetType: 'recovery_drill', targetId: d.id, afterState: { environment: d.environment, outcome: d.outcome, rpoMinutes: d.rpoMinutes, rtoMinutes: d.rtoMinutes }, requestMeta: meta });
    return d;
  }

  // ── Provider budgets ────────────────────────────────────────────────────

  async budgetList(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, READ);
    const rows = await this.prisma.providerBudget.findMany({ orderBy: { provider: 'asc' } });
    const since = monthStart();
    return {
      monthStart: since,
      providers: BUDGET_PROVIDERS,
      budgets: await Promise.all(
        rows.map(async (b) => {
          const used = await this.budgets.usage(b);
          const cap = b.capMinor ?? b.capUnits ?? 0n;
          return { ...b, capMinor: b.capMinor?.toString() ?? null, capUnits: b.capUnits?.toString() ?? null, used: used.toString(), unit: b.capMinor !== null ? `${b.currency} minor units` : b.provider === 'openai' ? 'tokens' : 'calls', exceeded: used >= cap };
        }),
      ),
    };
  }

  async setBudget(actor: AuthenticatedActor, input: BudgetInput, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, OPS_MANAGE);
    assertStepUp(actor);
    if (!(BUDGET_PROVIDERS as readonly string[]).includes(input.provider)) throw new BadRequestException({ code: 'PROVIDER_INVALID', message: 'Unknown provider.' });
    const cost = input.capMinor ?? null;
    const units = input.capUnits ?? null;
    if ((cost === null) === (units === null)) throw new BadRequestException({ code: 'CAP_INVALID', message: 'Set either a cost cap or a unit cap.' });
    const currency = cost !== null ? (input.currency ?? '').toUpperCase() : null;
    if (cost !== null && !/^[A-Z]{3}$/.test(currency ?? '')) throw new BadRequestException({ code: 'CAP_INVALID', message: 'A cost cap needs a currency.' });
    const data = { capMinor: cost !== null ? BigInt(cost) : null, currency, capUnits: units !== null ? BigInt(units) : null, mode: input.mode, note: input.note.trim(), updatedBy: actor.userId, alertedFor: null };
    const before = await this.prisma.providerBudget.findUnique({ where: { provider: input.provider } });
    const b = await this.prisma.providerBudget.upsert({ where: { provider: input.provider }, create: { provider: input.provider, ...data }, update: data });
    this.budgets.invalidate(input.provider);
    const show = (x: typeof before) => (x ? { capMinor: x.capMinor?.toString() ?? null, currency: x.currency, capUnits: x.capUnits?.toString() ?? null, mode: x.mode } : null);
    await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'ops.budget.set', targetType: 'provider_budget', targetId: b.id, beforeState: show(before), afterState: show(b), reason: input.note, requestMeta: meta });
    return { ...b, capMinor: b.capMinor?.toString() ?? null, capUnits: b.capUnits?.toString() ?? null };
  }

  // ── Settings: storage and integrations ─────────────────────────────────

  async storageSettings(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, READ);
    return this.storage.describe();
  }

  /** Runs the storage probe (write, read, signed and expired URL, delete) and audits the result. */
  async testStorage(actorId: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, OPS_MANAGE);
    const result = await this.storage.probe();
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'ops.storage.test', targetType: 'storage', targetId: null, afterState: { ok: result.ok, driver: result.driver, steps: result.steps.map((s) => `${s.step}:${s.ok ? 'ok' : 'failed'}`) }, requestMeta: meta });
    return result;
  }

  /** Which external services are configured. Values are never returned, only presence. */
  async integrations(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, READ);
    const has = (...keys: string[]) => keys.every((k) => !!this.config.get<string>(k));
    const any = (...keys: string[]) => keys.some((k) => !!this.config.get<string>(k));
    const storage = this.storage.describe();
    return [
      { key: 'stripe', label: 'Stripe payments', area: 'Billing', configured: has('STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET'), detail: has('STRIPE_SECRET_KEY') && !has('STRIPE_WEBHOOK_SECRET') ? 'Secret key set; webhook secret missing.' : null },
      { key: 'stripe-connect', label: 'Stripe Connect payouts', area: 'Marketplace', configured: has('STRIPE_SECRET_KEY', 'STRIPE_CONNECT_WEBHOOK_SECRET'), detail: null },
      { key: 'ses', label: 'Amazon SES email', area: 'Communications', configured: has('SES_REGION') || this.config.get<string>('EMAIL_LOG_ONLY') === 'true', detail: this.config.get<string>('EMAIL_LOG_ONLY') === 'true' ? 'Log-only mode: email is printed, not sent.' : null },
      { key: 'storage', label: 'Object storage (IONOS / S3)', area: 'Storage', configured: storage.driver === 's3', detail: storage.driver === 's3' ? `Bucket ${storage.bucket}${storage.endpointHost ? ` at ${storage.endpointHost}` : ''}` : 'Local disk storage.' },
      { key: 'clamav', label: 'ClamAV malware scanning', area: 'Storage', configured: has('CLAMAV_HOST'), detail: null },
      { key: 'openai', label: 'OpenAI', area: 'AI', configured: has('OPENAI_API_KEY'), detail: null },
      { key: 'dataforseo', label: 'DataForSEO', area: 'Search data', configured: has('DATAFORSEO_LOGIN', 'DATAFORSEO_PASSWORD'), detail: null },
      { key: 'google', label: 'Google sign-in for Search Console / Analytics', area: 'Integrations', configured: any('GOOGLE_CLIENT_ID', 'GOOGLE_OAUTH_CLIENT_ID') && any('GOOGLE_CLIENT_SECRET', 'GOOGLE_OAUTH_CLIENT_SECRET'), detail: null },
      { key: 'pagespeed', label: 'Google PageSpeed', area: 'Integrations', configured: true, detail: any('GOOGLE_PAGESPEED_API_KEY', 'PAGESPEED_API_KEY') ? 'Server API key set.' : 'Keyless (rate-limited).' },
      { key: 'redis', label: 'Redis (queues, rate limits)', area: 'Infrastructure', configured: has('REDIS_URL'), detail: has('REDIS_URL') ? null : 'PostgreSQL queue and in-process rate limits.' },
      { key: 'backups', label: 'Backup reporting', area: 'Operations', configured: has('BACKUP_REPORT_SECRET'), detail: null },
      { key: 'revalidate', label: 'Website cache revalidation', area: 'Content', configured: has('WEB_REVALIDATE_URL', 'REVALIDATE_SECRET'), detail: null },
    ];
  }

  // ── Fraud & abuse signals ───────────────────────────────────────────────

  /**
   * Signals for review, each from stored records and linked to the screen
   * where staff act on it. Nothing here blocks anyone automatically.
   */
  async fraudSignals(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, READ);
    const day = new Date(Date.now() - 86_400_000);
    const month = new Date(Date.now() - 30 * 86_400_000);
    const [paymentDisputes, openCases, restrictions, failedPayouts, referralBursts, usageSpikes] = await Promise.all([
      this.prisma.webhookEvent.findMany({ where: { provider: 'stripe', eventType: { startsWith: 'charge.dispute.' }, receivedAt: { gte: month } }, orderBy: { receivedAt: 'desc' }, take: 50, select: { id: true, eventType: true, providerEventId: true, receivedAt: true } }),
      this.prisma.marketplaceCase.groupBy({ by: ['kind'], where: { status: { in: ['OPEN', 'UNDER_REVIEW'] } }, _count: true }),
      this.prisma.userRestriction.count({ where: { state: 'ACTIVE', createdAt: { gte: month } } }),
      this.prisma.sellerPayout.findMany({ where: { status: 'FAILED', createdAt: { gte: month } }, orderBy: { createdAt: 'desc' }, take: 25, select: { id: true, sellerId: true, amountMinor: true, currency: true, failureReason: true, createdAt: true } }),
      this.prisma.$queryRaw<{ partner_id: string; n: bigint }[]>(Prisma.sql`SELECT partner_id, count(*)::bigint AS n FROM partner_referrals WHERE attributed_at >= ${day} GROUP BY 1 HAVING count(*) >= 10 ORDER BY 2 DESC LIMIT 20`),
      this.prisma.$queryRaw<{ workspace_id: string; today: number; avg: number }[]>(Prisma.sql`
        WITH t AS (SELECT workspace_id, sum(units) AS today FROM usage_events WHERE occurred_at >= ${day} GROUP BY 1),
             b AS (SELECT workspace_id, sum(units) / 30.0 AS avg FROM usage_events WHERE occurred_at >= ${month} AND occurred_at < ${day} GROUP BY 1)
        SELECT t.workspace_id, t.today::float8 AS today, coalesce(b.avg, 0)::float8 AS avg FROM t LEFT JOIN b USING (workspace_id)
         WHERE t.today >= 50 AND t.today > 5 * coalesce(b.avg, 0) ORDER BY t.today DESC LIMIT 20`),
    ]);
    const [partners, workspaces] = await Promise.all([
      this.prisma.partnerAccount.findMany({ where: { id: { in: referralBursts.map((r) => r.partner_id) } }, select: { id: true, displayName: true, code: true } }),
      this.prisma.workspace.findMany({ where: { id: { in: usageSpikes.map((u) => u.workspace_id) } }, select: { id: true, name: true } }),
    ]);
    return {
      paymentDisputes,
      openCases: openCases.map((c) => ({ kind: c.kind, count: c._count })),
      newRestrictions30d: restrictions,
      failedPayouts: failedPayouts.map((p) => ({ ...p, amountMinor: p.amountMinor.toString() })),
      referralBursts: referralBursts.map((r) => ({ partnerId: r.partner_id, referrals24h: Number(r.n), partner: partners.find((p) => p.id === r.partner_id) ?? null })),
      usageSpikes: usageSpikes.map((u) => ({ workspaceId: u.workspace_id, name: workspaces.find((w) => w.id === u.workspace_id)?.name ?? null, units24h: Math.round(u.today), dailyAverage30d: Math.round(u.avg * 10) / 10 })),
    };
  }
}
