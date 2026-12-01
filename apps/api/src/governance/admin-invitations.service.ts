import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ScopeType } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { EmailService } from '../notifications/email.service';
import { RequestMeta } from '../common/types/request-meta.type';

const MANAGE = 'admin.access.manage';
const TTL_DAYS = 7;
const hash = (token: string) => createHash('sha256').update(`admin-invite:${token}`).digest('hex');

/**
 * Administrator Invitations (Super Admin V12). An administrator invites an
 * email address to a platform role. The invitee signs in (or signs up) with
 * that address and accepts; the role is then granted through the normal
 * assignment path on the inviter's authority, so anti-escalation and the
 * Super Admin rule still apply at acceptance time. Tokens are single use and
 * stored hashed.
 */
@Injectable()
export class AdminInvitationsService {
  private readonly log = new Logger(AdminInvitationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly email: EmailService,
    private readonly config: ConfigService,
  ) {}

  private get webUrl() {
    return (this.config.get<string>('WEB_URL') ?? (this.config.get<string>('CORS_ORIGINS') ?? 'http://localhost:3000').split(',')[0]).replace(/\/$/, '');
  }

  async list(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, MANAGE);
    await this.prisma.adminInvitation.updateMany({ where: { status: 'PENDING', expiresAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
    const rows = await this.prisma.adminInvitation.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
    const [roles, people] = await Promise.all([
      this.prisma.role.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.roleId))] } }, select: { id: true, key: true, name: true } }),
      this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.invitedBy, r.acceptedBy].filter((x): x is string => !!x)))] } }, select: { id: true, email: true } }),
    ]);
    return rows.map(({ tokenHash: _t, ...r }) => ({ ...r, role: roles.find((x) => x.id === r.roleId) ?? null, invitedByEmail: people.find((p) => p.id === r.invitedBy)?.email ?? null }));
  }

  async invite(actorId: string, input: { email: string; roleId: string; note: string }, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, MANAGE);
    const email = input.email.trim().toLowerCase();
    const role = await this.prisma.role.findUnique({ where: { id: input.roleId }, include: { permissions: { include: { permission: true } } } });
    if (!role) throw new NotFoundException({ code: 'ROLE_NOT_FOUND', message: 'Role not found.' });
    if (role.key === 'SUPER_ADMIN') throw new ForbiddenException({ code: 'SUPER_ADMIN_GRANT_REQUIRES_APPROVAL', message: 'Super Admin access is granted only through Administration → Super Administrator, with a second Super Admin approving.' });
    for (const rp of role.permissions) {
      if (!(await this.rbac.hasPermission(actorId, rp.permission.key))) throw new ForbiddenException({ code: 'ESCALATION_NOT_ALLOWED', message: 'You can only invite to roles whose permissions you hold.' });
    }
    const me = await this.prisma.user.findUnique({ where: { id: actorId }, select: { email: true } });
    if (me?.email.toLowerCase() === email) throw new ForbiddenException({ code: 'SELF_ASSIGNMENT_NOT_ALLOWED', message: 'You cannot invite yourself.' });
    await this.prisma.adminInvitation.updateMany({ where: { email, status: 'PENDING', expiresAt: { lt: new Date() } }, data: { status: 'EXPIRED' } });
    if (await this.prisma.adminInvitation.findFirst({ where: { email, status: 'PENDING' } })) throw new ConflictException({ code: 'INVITATION_PENDING', message: 'This address already has an open invitation. Revoke it first.' });
    const token = randomBytes(32).toString('base64url');
    const inv = await this.prisma.adminInvitation.create({ data: { email, roleId: role.id, tokenHash: hash(token), note: input.note.trim(), invitedBy: actorId, expiresAt: new Date(Date.now() + TTL_DAYS * 86_400_000) } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'admin.invitation.create', targetType: 'admin_invitation', targetId: inv.id, afterState: { email, role: role.key }, reason: input.note, requestMeta: meta });
    const link = `${this.webUrl}/admin-invite?token=${token}`;
    let emailed = false;
    if (this.email.configured) {
      try {
        await this.email.send({
          to: email,
          subject: `You're invited to administer AmpliVerify (${role.name})`,
          text: `You have been invited to the AmpliVerify administration area with the role "${role.name}".\n\nSign in or create an account with this email address (${email}), turn on two-factor authentication, then accept the invitation:\n\n${link}\n\nThe link expires in ${TTL_DAYS} days and works once. If you did not expect this, ignore this email.`,
        });
        emailed = true;
      } catch (e) {
        this.log.warn(`Invitation email failed: ${(e as Error).message}`);
      }
    }
    // The link is returned once so it can be shared another way if email is unavailable.
    return { id: inv.id, email, role: { key: role.key, name: role.name }, expiresAt: inv.expiresAt, emailed, link };
  }

  async revoke(actorId: string, id: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, MANAGE);
    const moved = await this.prisma.adminInvitation.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'REVOKED', revokedBy: actorId, revokedAt: new Date() } });
    if (moved.count !== 1) throw new ConflictException({ code: 'INVITATION_NOT_PENDING', message: 'This invitation is no longer open.' });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'admin.invitation.revoke', targetType: 'admin_invitation', targetId: id, requestMeta: meta });
    return { id, revoked: true };
  }

  /** What the signed-in invitee is about to accept (no grant yet). */
  async preview(userId: string, token: string) {
    const inv = await this.open(token);
    const [role, me] = await Promise.all([this.prisma.role.findUnique({ where: { id: inv.roleId }, select: { key: true, name: true, description: true } }), this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } })]);
    return { email: inv.email, role, expiresAt: inv.expiresAt, emailMatches: me?.email.toLowerCase() === inv.email.toLowerCase() };
  }

  async accept(userId: string, token: string, meta?: RequestMeta) {
    const inv = await this.open(token);
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!me || me.email.toLowerCase() !== inv.email.toLowerCase()) throw new ForbiddenException({ code: 'INVITATION_EMAIL_MISMATCH', message: `Sign in with ${inv.email} to accept this invitation.` });
    // Claim first so the token can only be used once, then grant on the inviter's authority.
    const claimed = await this.prisma.adminInvitation.updateMany({ where: { id: inv.id, status: 'PENDING' }, data: { status: 'ACCEPTED', acceptedBy: userId, acceptedAt: new Date() } });
    if (claimed.count !== 1) throw new ConflictException({ code: 'INVITATION_NOT_PENDING', message: 'This invitation has already been used.' });
    try {
      const assignment = await this.rbac.createAssignment(inv.invitedBy, { userId, roleId: inv.roleId, scopeType: ScopeType.GLOBAL }, meta);
      await this.prisma.adminInvitation.update({ where: { id: inv.id }, data: { assignmentId: (assignment as { id: string }).id } });
      await this.audit.record({ actorUserId: userId, actorRole: 'user', action: 'admin.invitation.accept', targetType: 'admin_invitation', targetId: inv.id, afterState: { assignmentId: (assignment as { id: string }).id }, requestMeta: meta });
      return { accepted: true };
    } catch (e) {
      // Grant refused (e.g. the inviter lost the authority): reopen nothing; record why.
      await this.prisma.adminInvitation.update({ where: { id: inv.id }, data: { status: 'REVOKED', revokedAt: new Date() } });
      await this.audit.record({ actorUserId: userId, actorRole: 'user', action: 'admin.invitation.grant_refused', targetType: 'admin_invitation', targetId: inv.id, reason: (e as Error).message.slice(0, 500), requestMeta: meta });
      throw e;
    }
  }

  private async open(token: string) {
    if (!/^[\w-]{20,100}$/.test(token)) throw new BadRequestException({ code: 'INVITATION_INVALID', message: 'This invitation link is invalid.' });
    const inv = await this.prisma.adminInvitation.findUnique({ where: { tokenHash: hash(token) } });
    if (!inv || inv.status !== 'PENDING') throw new NotFoundException({ code: 'INVITATION_INVALID', message: 'This invitation is invalid or has already been used.' });
    if (inv.expiresAt < new Date()) {
      await this.prisma.adminInvitation.updateMany({ where: { id: inv.id, status: 'PENDING' }, data: { status: 'EXPIRED' } });
      throw new NotFoundException({ code: 'INVITATION_EXPIRED', message: 'This invitation has expired. Ask for a new one.' });
    }
    return inv;
  }
}
