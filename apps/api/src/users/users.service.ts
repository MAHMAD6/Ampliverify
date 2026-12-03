import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SyncUserDto } from '../auth/dto/sync-user.dto';

const PUBLIC_USER_FIELDS = {
  id: true,
  email: true,
  displayName: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findByAuthSubject(authSubject: string) {
    return this.prisma.user.findUnique({ where: { authSubject } });
  }

  async findByIdOrThrow(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: PUBLIC_USER_FIELDS });
    if (!user) {
      throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });
    }
    return user;
  }

  /** The signed-in user plus whether they have started selling (drives the Finances and Seller navigation). */
  async me(id: string) {
    const [user, seller] = await Promise.all([this.findByIdOrThrow(id), this.prisma.sellerProfile.findUnique({ where: { userId: id }, select: { status: true } })]);
    return { ...user, seller: seller ? { status: seller.status } : null };
  }

  /** Provision or update the API user from the trusted auth service. */
  async syncAuthUser(dto: SyncUserDto) {
    const email = dto.email.trim();
    return this.prisma.$transaction(async (tx) => {
      const [bySubject, byEmail] = await Promise.all([
        tx.user.findUnique({ where: { authSubject: dto.authSubject } }),
        tx.user.findUnique({ where: { email } }),
      ]);

      if (byEmail && byEmail.authSubject !== dto.authSubject) {
        throw new ConflictException({
          code: 'AUTH_EMAIL_CONFLICT',
          message: 'This email is already linked to another authentication subject.',
        });
      }

      if (!bySubject) {
        const created = await tx.user.create({
          data: {
            authSubject: dto.authSubject,
            email,
            displayName: dto.displayName ?? null,
            status: dto.status ?? UserStatus.ACTIVE,
          },
          select: PUBLIC_USER_FIELDS,
        });
        await this.audit.record(
          {
            action: 'user.provision',
            targetType: 'user',
            targetId: created.id,
            afterState: { email: created.email, status: created.status },
          },
          tx,
        );
        return created;
      }

      const updated = await tx.user.update({
        where: { id: bySubject.id },
        data: {
          email,
          ...(dto.displayName !== undefined && { displayName: dto.displayName }),
          ...(dto.status !== undefined && { status: dto.status }),
        },
        select: PUBLIC_USER_FIELDS,
      });
      if (updated.status !== bySubject.status || updated.email !== bySubject.email) {
        await this.audit.record(
          {
            action: 'user.sync',
            targetType: 'user',
            targetId: updated.id,
            beforeState: { email: bySubject.email, status: bySubject.status },
            afterState: { email: updated.email, status: updated.status },
          },
          tx,
        );
      }
      return updated;
    });
  }

  async statusCounts() {
    const rows = await this.prisma.user.groupBy({ by: ['status'], _count: true });
    const byStatus = Object.fromEntries(rows.map((r) => [r.status, r._count])) as Record<string, number>;
    return { total: rows.reduce((n, r) => n + r._count, 0), byStatus };
  }

  /**
   * Admin user list (AT-007): newest first, paged on the server. `q` matches
   * an exact user ID, or email / display name (case-insensitive).
   */
  listAll(limit = 100, opts: { q?: string; offset?: number } = {}) {
    const term = opts.q?.trim().slice(0, 200);
    const isId = !!term && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(term);
    return this.prisma.user.findMany({
      where: !term ? {} : isId ? { id: term.toLowerCase() } : { OR: [{ email: { contains: term, mode: 'insensitive' } }, { displayName: { contains: term, mode: 'insensitive' } }] },
      select: PUBLIC_USER_FIELDS,
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: Math.min(Math.max(limit, 1), 500),
      skip: Math.min(Math.max(opts.offset ?? 0, 0), 100_000),
    });
  }
}
