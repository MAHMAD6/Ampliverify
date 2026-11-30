import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ScopeType } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../common/types/request-meta.type';
import { AuthenticatedActor } from '../common/types/actor.type';
import { assertStepUp } from '../common/utils/step-up';

const REQUEST_TTL_HOURS = 72;

/**
 * Owner-level Super Administrator grants (V10 admin/customer boundary,
 * Business Rules §8 "Grant Super Admin"). One Super Admin proposes, a
 * different Super Admin approves; both need recent MFA. Nobody can request
 * or approve their own elevation. Requests expire after 72 hours.
 */
@Injectable()
export class SuperAdminAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private async isSuperAdmin(userId: string) {
    return (await this.prisma.roleAssignment.count({ where: { userId, scopeType: ScopeType.GLOBAL, revokedAt: null, role: { key: 'SUPER_ADMIN' } } })) > 0;
  }

  private async assertSuperAdmin(userId: string) {
    if (!(await this.isSuperAdmin(userId))) throw new ForbiddenException({ code: 'SUPER_ADMIN_REQUIRED', message: 'Only a Super Admin can manage Super Admin access.' });
  }

  async overview(actorId: string) {
    await this.assertSuperAdmin(actorId);
    const [holders, requests] = await Promise.all([
      this.prisma.roleAssignment.findMany({ where: { scopeType: ScopeType.GLOBAL, revokedAt: null, role: { key: 'SUPER_ADMIN' } }, orderBy: { createdAt: 'asc' }, select: { id: true, createdAt: true, createdBy: true, user: { select: { id: true, email: true, displayName: true, status: true } } } }),
      this.prisma.adminAccessRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
    ]);
    const ids = [...new Set(requests.flatMap((r) => [r.userId, r.requestedById, r.decidedById]).filter((x): x is string => !!x))];
    const users = ids.length ? await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, email: true, displayName: true } }) : [];
    const u = new Map(users.map((x) => [x.id, x]));
    const now = new Date();
    return {
      holders: holders.map((h) => ({ assignmentId: h.id, since: h.createdAt, user: h.user })),
      requests: requests.map((r) => ({ ...r, status: r.status === 'PENDING' && r.expiresAt <= now ? 'EXPIRED' : r.status, user: u.get(r.userId) ?? null, requestedBy: u.get(r.requestedById) ?? null, decidedBy: r.decidedById ? (u.get(r.decidedById) ?? null) : null, canDecide: r.status === 'PENDING' && r.expiresAt > now && r.requestedById !== actorId && r.userId !== actorId })),
    };
  }

  async request(actor: AuthenticatedActor, userId: string, reason: string, meta?: RequestMeta) {
    await this.assertSuperAdmin(actor.userId);
    if (!reason?.trim() || reason.trim().length < 10) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Explain why this person needs Super Admin access (at least 10 characters).' });
    if (userId === actor.userId) throw new ForbiddenException({ code: 'SELF_ELEVATION_NOT_ALLOWED', message: 'You cannot request Super Admin access for yourself.' });
    assertStepUp(actor);
    const target = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, status: true, deletedAt: true } });
    if (!target || target.deletedAt) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
    if (target.status !== 'ACTIVE') throw new ConflictException({ code: 'USER_NOT_ACTIVE', message: 'Only an active account can be granted Super Admin.' });
    if (await this.isSuperAdmin(userId)) throw new ConflictException({ code: 'ALREADY_SUPER_ADMIN', message: 'This person is already a Super Admin.' });
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'super-admin-request:' + userId}))`;
      if (await tx.adminAccessRequest.count({ where: { userId, status: 'PENDING', expiresAt: { gt: new Date() } } })) throw new ConflictException({ code: 'REQUEST_PENDING', message: 'A request for this person is already waiting for approval.' });
      const created = await tx.adminAccessRequest.create({ data: { userId, roleKey: 'SUPER_ADMIN', reason: reason.trim(), requestedById: actor.userId, expiresAt: new Date(Date.now() + REQUEST_TTL_HOURS * 3_600_000) } });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'super_admin', action: 'access.super_admin.request', targetType: 'user', targetId: userId, afterState: { requestId: created.id }, reason: reason.trim(), requestMeta: meta }, tx);
      return created;
    });
  }

  async decide(actor: AuthenticatedActor, requestId: string, decision: 'APPROVE' | 'REJECT', note: string, meta?: RequestMeta) {
    await this.assertSuperAdmin(actor.userId);
    if (decision !== 'APPROVE' && decision !== 'REJECT') throw new BadRequestException({ code: 'INVALID_DECISION', message: 'Choose approve or reject.' });
    if (!note?.trim() || note.trim().length < 5) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Enter a decision note of at least 5 characters.' });
    const r = await this.prisma.adminAccessRequest.findUnique({ where: { id: requestId } });
    if (!r) throw new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'Request not found.' });
    if (r.requestedById === actor.userId || r.userId === actor.userId) throw new ForbiddenException({ code: 'INDEPENDENT_APPROVAL_REQUIRED', message: 'A different Super Admin must decide this request.' });
    assertStepUp(actor);
    return this.prisma.$transaction(async (tx) => {
      const fresh = await tx.adminAccessRequest.findUniqueOrThrow({ where: { id: r.id } });
      if (fresh.status !== 'PENDING') throw new ConflictException({ code: 'REQUEST_DECIDED', message: 'This request was already decided.' });
      if (fresh.expiresAt <= new Date()) {
        await tx.adminAccessRequest.update({ where: { id: r.id }, data: { status: 'EXPIRED' } });
        throw new ConflictException({ code: 'REQUEST_EXPIRED', message: 'This request expired. Ask for a new one.' });
      }
      let assignmentId: string | null = null;
      if (decision === 'APPROVE') {
        const role = await tx.role.findUniqueOrThrow({ where: { key: 'SUPER_ADMIN' } });
        const existing = await tx.roleAssignment.findFirst({ where: { userId: r.userId, roleId: role.id, scopeType: ScopeType.GLOBAL, revokedAt: null } });
        assignmentId = existing?.id ?? (await tx.roleAssignment.create({ data: { userId: r.userId, roleId: role.id, scopeType: ScopeType.GLOBAL, createdBy: actor.userId } })).id;
      }
      const n = await tx.adminAccessRequest.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: decision === 'APPROVE' ? 'APPROVED' : 'REJECTED', decidedById: actor.userId, decidedAt: new Date(), decisionNote: note.trim(), assignmentId } });
      if (n.count !== 1) throw new ConflictException({ code: 'REQUEST_DECIDED', message: 'This request was already decided.' });
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'super_admin', action: decision === 'APPROVE' ? 'access.super_admin.grant' : 'access.super_admin.reject', targetType: 'user', targetId: r.userId, afterState: { requestId: r.id, requestedBy: r.requestedById, assignmentId }, reason: note.trim(), requestMeta: meta }, tx);
      return tx.adminAccessRequest.findUniqueOrThrow({ where: { id: r.id } });
    });
  }
}
