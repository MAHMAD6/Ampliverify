import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { AppealStatus, Prisma, RestrictionAction, RestrictionScope, RestrictionState } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RequestMeta } from '../common/types/request-meta.type';
import { AuthenticatedActor } from '../common/types/actor.type';
import { assertStepUp } from '../common/utils/step-up';

export type ModerationInput = {
  scope: RestrictionScope;
  action: RestrictionAction;
  reason: string;
  severity?: string;
  caseId?: string;
  evidenceRef?: string;
  expiresAt?: string;
  idempotencyKey: string;
};

const MAX_SUSPENSION_DAYS = 365;
const SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const userSelect = { id: true, email: true, displayName: true } as const;

/** A restriction blocks access while it is ACTIVE, is a suspension or ban, and (for suspensions) has not expired. */
export function blocks(r: { state: RestrictionState; action: RestrictionAction; expiresAt: Date | null }, now = new Date()) {
  if (r.state !== 'ACTIVE' || r.action === 'WARN') return false;
  return r.action === 'BAN' || !r.expiresAt || r.expiresAt > now;
}

/**
 * Customer warnings and restrictions (V4 guide §8; V12 moderation; acceptance
 * AT-009 – AT-011). SYSTEM and MARKETPLACE are separate enforcement domains:
 * a marketplace restriction never blocks SEO tools, a system restriction
 * blocks the whole account. Restrictions are enforced on every API request by
 * PlatformGuard (not by the UI), are never deleted, and every change is
 * audited in the same transaction.
 */
@Injectable()
export class ModerationService implements OnModuleInit {
  private readonly logger = new Logger(ModerationService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.jobs.registerPeriodic('moderation.expire', 5 * 60_000, () => this.expire().then(() => undefined));
  }

  /** Permission needed for an action: system bans are reserved; marketplace moderators act only on the marketplace scope. */
  private async assertMayModerate(actorId: string, scope: RestrictionScope, action: RestrictionAction) {
    if (scope === 'SYSTEM' && action === 'BAN') return this.rbac.assertGlobalPermission(actorId, 'user.system_ban');
    if (scope === 'SYSTEM') return this.rbac.assertGlobalPermission(actorId, 'user.moderate');
    if (await this.rbac.hasPermission(actorId, 'user.moderate')) return;
    return this.rbac.assertGlobalPermission(actorId, 'marketplace.moderate');
  }

  /** Protected targets: yourself, Super Admins, and (unless you may system-ban) other administrators. */
  private async assertTarget(actorId: string, targetId: string) {
    if (actorId === targetId) throw new ForbiddenException({ code: 'SELF_MODERATION_NOT_ALLOWED', message: 'You cannot take moderation action on your own account.' });
    const target = await this.prisma.user.findUnique({ where: { id: targetId }, select: { ...userSelect, authSubject: true, deletedAt: true } });
    if (!target || target.deletedAt) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
    const roles = await this.prisma.roleAssignment.findMany({ where: { userId: targetId, scopeType: 'GLOBAL', revokedAt: null }, select: { role: { select: { key: true } } } });
    const keys = roles.map((r) => r.role.key);
    if (keys.includes('SUPER_ADMIN')) throw new ForbiddenException({ code: 'PROTECTED_ACCOUNT', message: 'Super Admin accounts cannot be restricted here. Use the owner-level access review.' });
    if (keys.length && !(await this.rbac.hasPermission(actorId, 'user.system_ban'))) {
      throw new ForbiddenException({ code: 'PROTECTED_ACCOUNT', message: 'Restricting an administrator needs Super Admin authority.' });
    }
    return target;
  }

  private validate(input: ModerationInput, now = new Date()) {
    const reason = input.reason?.trim();
    if (!reason || reason.length < 5) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Enter a reason of at least 5 characters.' });
    const severity = (input.severity ?? 'MEDIUM').toUpperCase();
    if (!SEVERITIES.includes(severity)) throw new BadRequestException({ code: 'INVALID_SEVERITY', message: 'Severity must be low, medium, high or critical.' });
    let expiresAt: Date | null = null;
    if (input.action === 'SUSPEND') {
      if (!input.expiresAt) throw new BadRequestException({ code: 'EXPIRY_REQUIRED', message: 'A suspension needs an end date and time (UTC).' });
      expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now) throw new BadRequestException({ code: 'INVALID_EXPIRY', message: 'The suspension must end in the future.' });
      if (expiresAt.getTime() - now.getTime() > MAX_SUSPENSION_DAYS * 86_400_000) throw new BadRequestException({ code: 'INVALID_EXPIRY', message: `A suspension can last at most ${MAX_SUSPENSION_DAYS} days; use a ban for longer.` });
    } else if (input.expiresAt) {
      throw new BadRequestException({ code: 'INVALID_EXPIRY', message: 'Only suspensions have an end date.' });
    }
    const key = input.idempotencyKey?.trim();
    if (!key || !/^[A-Za-z0-9_.:-]{8,120}$/.test(key)) throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'A request ID is required.' });
    return { reason, severity, expiresAt, key, caseId: input.caseId?.trim() || null, evidenceRef: input.evidenceRef?.trim() || null };
  }

  /**
   * Warn, suspend or ban a customer in one scope. Replaying the same request
   * ID returns the original decision. A SYSTEM suspension or ban returns the
   * auth subject so the caller revokes every sign-in session.
   */
  async act(actor: AuthenticatedActor, targetId: string, input: ModerationInput, meta?: RequestMeta) {
    if (!Object.values(RestrictionScope).includes(input.scope) || !Object.values(RestrictionAction).includes(input.action)) {
      throw new BadRequestException({ code: 'INVALID_ACTION', message: 'Choose a scope and an action.' });
    }
    await this.assertMayModerate(actor.userId, input.scope, input.action);
    const v = this.validate(input);
    const existing = await this.prisma.userRestriction.findUnique({ where: { idempotencyKey: v.key } });
    if (existing) {
      if (existing.createdById !== actor.userId || existing.userId !== targetId) throw new ConflictException({ code: 'IDEMPOTENCY_KEY_REUSED', message: 'This request ID was already used for a different action.' });
      return { restriction: existing, replayed: true, revokeSessionsFor: null };
    }
    if (input.action !== 'WARN') assertStepUp(actor);
    const target = await this.assertTarget(actor.userId, targetId);

    const restriction = await this.prisma.$transaction(
      async (tx) => {
        // Serialize decisions per user so two moderators cannot stack the same restriction.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'moderation:' + targetId}))`;
        if (input.action !== 'WARN') {
          const active = await tx.userRestriction.findMany({ where: { userId: targetId, scope: input.scope, state: 'ACTIVE', action: { in: ['SUSPEND', 'BAN'] } } });
          const blocking = active.filter((r) => blocks(r));
          if (blocking.some((r) => r.action === 'BAN')) throw new ConflictException({ code: 'ALREADY_BANNED', message: 'This account is already banned in this scope.' });
          if (input.action === 'SUSPEND' && blocking.length) throw new ConflictException({ code: 'ALREADY_SUSPENDED', message: 'This account already has an active suspension in this scope. Lift it first or ban.' });
        }
        const created = await tx.userRestriction.create({
          data: { userId: targetId, scope: input.scope, action: input.action, severity: v.severity, reason: v.reason, caseId: v.caseId, evidenceRef: v.evidenceRef, expiresAt: v.expiresAt, createdById: actor.userId, idempotencyKey: v.key },
        });
        await this.audit.record(
          {
            actorUserId: actor.userId,
            actorRole: 'admin',
            action: `moderation.${input.scope.toLowerCase()}.${input.action.toLowerCase()}`,
            targetType: 'user',
            targetId,
            afterState: { restrictionId: created.id, scope: input.scope, action: input.action, severity: v.severity, expiresAt: v.expiresAt?.toISOString() ?? null, caseId: v.caseId, evidenceRef: v.evidenceRef },
            reason: v.reason,
            requestMeta: meta,
          },
          tx,
        );
        return created;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    await this.notifyUser(targetId, restriction.scope, restriction.action, restriction.reason, restriction.expiresAt);
    const revoke = restriction.scope === 'SYSTEM' && restriction.action !== 'WARN';
    return { restriction, replayed: false, revokeSessionsFor: revoke ? target.authSubject : null };
  }

  /** Restore: lift an active restriction with a recorded rationale. History is kept. */
  async lift(actor: AuthenticatedActor, restrictionId: string, reason: string, meta?: RequestMeta) {
    const r = await this.prisma.userRestriction.findUnique({ where: { id: restrictionId } });
    if (!r) throw new NotFoundException({ code: 'RESTRICTION_NOT_FOUND', message: 'Restriction not found.' });
    await this.assertMayModerate(actor.userId, r.scope, r.action);
    if (!reason?.trim() || reason.trim().length < 5) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Enter a reason of at least 5 characters.' });
    if (r.action !== 'WARN') assertStepUp(actor);
    if (actor.userId === r.userId) throw new ForbiddenException({ code: 'SELF_MODERATION_NOT_ALLOWED', message: 'You cannot lift a restriction on your own account.' });
    const lifted = await this.prisma.$transaction(async (tx) => {
      const n = await tx.userRestriction.updateMany({ where: { id: r.id, state: 'ACTIVE' }, data: { state: 'LIFTED', liftedById: actor.userId, liftedAt: new Date(), liftReason: reason.trim() } });
      if (n.count !== 1) throw new ConflictException({ code: 'RESTRICTION_NOT_ACTIVE', message: 'This restriction is no longer active.' });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: `moderation.${r.scope.toLowerCase()}.restore`, targetType: 'user', targetId: r.userId, beforeState: { restrictionId: r.id, state: r.state }, afterState: { restrictionId: r.id, state: 'LIFTED' }, reason: reason.trim(), requestMeta: meta }, tx);
      return tx.userRestriction.findUniqueOrThrow({ where: { id: r.id } });
    });
    if (r.action !== 'WARN') await this.notifyUser(r.userId, r.scope, 'RESTORED', reason.trim(), null);
    return lifted;
  }

  /** Expiry worker: ends suspensions whose end time passed. Evidence and history are retained. */
  async expire(now = new Date()) {
    const due = await this.prisma.userRestriction.findMany({ where: { state: 'ACTIVE', action: 'SUSPEND', expiresAt: { lte: now } }, take: 500 });
    let n = 0;
    for (const r of due) {
      await this.prisma.$transaction(async (tx) => {
        const u = await tx.userRestriction.updateMany({ where: { id: r.id, state: 'ACTIVE' }, data: { state: 'EXPIRED' } });
        if (u.count !== 1) return;
        n++;
        await this.audit.record({ actorUserId: null, actorRole: 'system', action: `moderation.${r.scope.toLowerCase()}.expire`, targetType: 'user', targetId: r.userId, beforeState: { restrictionId: r.id, state: 'ACTIVE' }, afterState: { restrictionId: r.id, state: 'EXPIRED' }, reason: 'Suspension period ended.' }, tx);
      });
    }
    if (n) this.logger.log(`Expired ${n} suspension(s).`);
    return n;
  }

  /** Active blocking restrictions for enforcement (cheap, indexed). */
  async blockingFor(userId: string) {
    const rows = await this.prisma.userRestriction.findMany({ where: { userId, state: 'ACTIVE', action: { in: ['SUSPEND', 'BAN'] } }, select: { id: true, scope: true, action: true, state: true, expiresAt: true } });
    const now = new Date();
    const active = rows.filter((r) => blocks(r, now));
    return { system: active.find((r) => r.scope === 'SYSTEM') ?? null, marketplace: active.find((r) => r.scope === 'MARKETPLACE') ?? null };
  }

  async list(actorId: string, f: { state?: string; scope?: string; action?: string; userId?: string; q?: string }) {
    await this.rbac.assertGlobalPermission(actorId, 'user.read');
    const where: Prisma.UserRestrictionWhereInput = {};
    if (f.state && f.state in RestrictionState) where.state = f.state as RestrictionState;
    if (f.scope && f.scope in RestrictionScope) where.scope = f.scope as RestrictionScope;
    if (f.action && f.action in RestrictionAction) where.action = f.action as RestrictionAction;
    if (f.userId && /^[0-9a-f-]{36}$/i.test(f.userId)) where.userId = f.userId;
    if (f.q?.trim()) {
      const users = await this.prisma.user.findMany({ where: { OR: [{ email: { contains: f.q.trim(), mode: 'insensitive' } }, { displayName: { contains: f.q.trim(), mode: 'insensitive' } }] }, select: { id: true }, take: 200 });
      where.userId = { in: users.map((u) => u.id) };
    }
    const rows = await this.prisma.userRestriction.findMany({ where, orderBy: { createdAt: 'desc' }, take: 500, include: { appeals: { orderBy: { createdAt: 'desc' }, take: 1 } } });
    const people = await this.people(rows.flatMap((r) => [r.userId, r.createdById, r.liftedById]));
    const now = new Date();
    return rows.map((r) => ({ ...r, blocking: blocks(r, now), user: people.get(r.userId) ?? null, createdBy: people.get(r.createdById) ?? null, liftedBy: r.liftedById ? (people.get(r.liftedById) ?? null) : null, latestAppeal: r.appeals[0] ?? null, appeals: undefined }));
  }

  private async people(ids: (string | null | undefined)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    const users = unique.length ? await this.prisma.user.findMany({ where: { id: { in: unique } }, select: userSelect }) : [];
    return new Map(users.map((u) => [u.id, u]));
  }

  // ── Customer side ───────────────────────────────────────────────────────

  /** The signed-in user's own restrictions (warnings included) and appeals. */
  async mine(userId: string) {
    const rows = await this.prisma.userRestriction.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50, include: { appeals: { orderBy: { createdAt: 'desc' } } } });
    const now = new Date();
    const view = rows.map((r) => ({ id: r.id, scope: r.scope, action: r.action, state: r.state, reason: r.reason, expiresAt: r.expiresAt, createdAt: r.createdAt, blocking: blocks(r, now), appeals: r.appeals.map((a) => ({ id: a.id, status: a.status, message: a.message, decisionNote: a.decisionNote, createdAt: a.createdAt, decidedAt: a.decidedAt })) }));
    return { systemRestricted: view.some((r) => r.blocking && r.scope === 'SYSTEM'), marketplaceRestricted: view.some((r) => r.blocking && r.scope === 'MARKETPLACE'), restrictions: view };
  }

  async appeal(userId: string, restrictionId: string, message: string, meta?: RequestMeta) {
    const text = message?.trim();
    if (!text || text.length < 20 || text.length > 4000) throw new BadRequestException({ code: 'INVALID_APPEAL', message: 'Explain your appeal in 20 to 4,000 characters.' });
    const r = await this.prisma.userRestriction.findFirst({ where: { id: restrictionId, userId } });
    if (!r) throw new NotFoundException({ code: 'RESTRICTION_NOT_FOUND', message: 'Restriction not found.' });
    if (r.state !== 'ACTIVE' || r.action === 'WARN') throw new ConflictException({ code: 'NOT_APPEALABLE', message: 'Only an active suspension or ban can be appealed.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'appeal:' + r.id}))`;
      if (await tx.moderationAppeal.count({ where: { restrictionId: r.id, status: 'OPEN' } })) throw new ConflictException({ code: 'APPEAL_OPEN', message: 'An appeal for this restriction is already being reviewed.' });
      const created = await tx.moderationAppeal.create({ data: { restrictionId: r.id, userId, message: text } });
      await this.audit.record({ actorUserId: userId, actorRole: 'customer', action: 'moderation.appeal.submit', targetType: 'user_restriction', targetId: r.id, afterState: { appealId: created.id }, requestMeta: meta }, tx);
      return created;
    });
  }

  async appeals(actorId: string, status?: string) {
    await this.rbac.assertGlobalPermission(actorId, 'user.read');
    const rows = await this.prisma.moderationAppeal.findMany({ where: status && status in AppealStatus ? { status: status as AppealStatus } : {}, orderBy: { createdAt: 'desc' }, take: 500, include: { restriction: true } });
    const people = await this.people(rows.flatMap((a) => [a.userId, a.decidedById, a.restriction.createdById]));
    return rows.map((a) => ({ ...a, user: people.get(a.userId) ?? null, decidedBy: a.decidedById ? (people.get(a.decidedById) ?? null) : null, restrictedBy: people.get(a.restriction.createdById) ?? null }));
  }

  /**
   * Independent appeal review: the administrator who imposed the restriction
   * cannot decide its appeal. Overturning lifts the restriction; history stays.
   */
  async decideAppeal(actor: AuthenticatedActor, appealId: string, decision: 'UPHELD' | 'OVERTURNED', note: string, meta?: RequestMeta) {
    if (decision !== 'UPHELD' && decision !== 'OVERTURNED') throw new BadRequestException({ code: 'INVALID_DECISION', message: 'Choose uphold or overturn.' });
    if (!note?.trim() || note.trim().length < 5) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Enter a decision note of at least 5 characters.' });
    const a = await this.prisma.moderationAppeal.findUnique({ where: { id: appealId }, include: { restriction: true } });
    if (!a) throw new NotFoundException({ code: 'APPEAL_NOT_FOUND', message: 'Appeal not found.' });
    await this.assertMayModerate(actor.userId, a.restriction.scope, a.restriction.action);
    if (a.restriction.createdById === actor.userId) throw new ForbiddenException({ code: 'INDEPENDENT_REVIEW_REQUIRED', message: 'Another administrator must review an appeal against your own decision.' });
    if (a.userId === actor.userId) throw new ForbiddenException({ code: 'SELF_MODERATION_NOT_ALLOWED', message: 'You cannot decide your own appeal.' });
    assertStepUp(actor);
    const result = await this.prisma.$transaction(async (tx) => {
      const n = await tx.moderationAppeal.updateMany({ where: { id: a.id, status: 'OPEN' }, data: { status: decision, decidedById: actor.userId, decisionNote: note.trim(), decidedAt: new Date() } });
      if (n.count !== 1) throw new ConflictException({ code: 'APPEAL_DECIDED', message: 'This appeal was already decided.' });
      if (decision === 'OVERTURNED') {
        await tx.userRestriction.updateMany({ where: { id: a.restrictionId, state: 'ACTIVE' }, data: { state: 'LIFTED', liftedById: actor.userId, liftedAt: new Date(), liftReason: `Appeal overturned: ${note.trim()}` } });
      }
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: `moderation.appeal.${decision.toLowerCase()}`, targetType: 'user', targetId: a.userId, afterState: { appealId: a.id, restrictionId: a.restrictionId, decision }, reason: note.trim(), requestMeta: meta }, tx);
      return tx.moderationAppeal.findUniqueOrThrow({ where: { id: a.id } });
    });
    await this.notifyUser(a.userId, a.restriction.scope, decision === 'OVERTURNED' ? 'RESTORED' : 'APPEAL_UPHELD', note.trim(), null);
    return result;
  }

  /** In-app notice plus email (best effort; the decision is already committed). */
  private async notifyUser(userId: string, scope: RestrictionScope, what: RestrictionAction | 'RESTORED' | 'APPEAL_UPHELD', reason: string, expiresAt: Date | null) {
    try {
      const m = await this.prisma.workspaceMembership.findFirst({ where: { userId, status: 'ACTIVE' }, orderBy: { joinedAt: 'asc' }, select: { workspaceId: true } });
      if (!m) return;
      const area = scope === 'SYSTEM' ? 'your AmpliVerify account' : 'your marketplace access';
      const title = { WARN: 'Account warning', SUSPEND: 'Access suspended', BAN: 'Access banned', RESTORED: 'Access restored', APPEAL_UPHELD: 'Appeal decision' }[what];
      const body =
        what === 'WARN'
          ? `We have recorded a warning on ${area}: ${reason}`
          : what === 'SUSPEND'
            ? `We have suspended ${area} until ${expiresAt?.toUTCString()}. Reason: ${reason}. You can appeal from Account → Restrictions.`
            : what === 'BAN'
              ? `We have banned ${area}. Reason: ${reason}. You can appeal from Account → Restrictions.`
              : what === 'RESTORED'
                ? `We have restored ${area}. ${reason}`
                : `We reviewed your appeal and the restriction on ${area} remains in place. ${reason}`;
      await this.notifications.notify({ workspaceId: m.workspaceId, userId, eventKey: 'account.restriction', title, body });
    } catch (e) {
      this.logger.warn(`Restriction notice for ${userId} failed: ${(e as Error).message}`);
    }
  }
}
