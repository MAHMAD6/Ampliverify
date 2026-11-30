import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { RequestMeta } from '../common/types/request-meta.type';
import { blocks } from './moderation.service';

type Money = { currency: string; amountMinor: string };

/** Sums integer minor units per currency; unlike currencies are never added together. */
function byCurrency(rows: { currency: string; amountMinor: bigint }[]): Money[] {
  const m = new Map<string, bigint>();
  for (const r of rows) m.set(r.currency, (m.get(r.currency) ?? 0n) + r.amountMinor);
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([currency, v]) => ({ currency, amountMinor: v.toString() }));
}

/**
 * Customer 360° profile (V12 cross-platform; acceptance AT-008). Every
 * section is read from the authoritative tables of this application with its
 * source and as-of time; nothing is inferred or fabricated. Money stays in
 * integer minor units per currency. Viewing is recorded in the audit log.
 */
@Injectable()
export class Customer360Service {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
  ) {}

  async profile(actorId: string, userId: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, 'user.read');
    const asOf = new Date();
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, displayName: true, status: true, createdAt: true, deletedAt: true } });
    if (!user) throw new NotFoundException({ code: 'USER_NOT_FOUND', message: 'User not found.' });

    const memberships = await this.prisma.workspaceMembership.findMany({
      where: { userId },
      select: {
        status: true,
        joinedAt: true,
        workspace: {
          select: {
            id: true,
            name: true,
            status: true,
            organization: { select: { id: true, name: true } },
            creditWallet: { select: { balanceCache: true } },
            subscriptions: { orderBy: { createdAt: 'desc' }, take: 1, select: { id: true, status: true, currentPeriodEnd: true, cancelAtPeriodEnd: true, plan: { select: { code: true, name: true } } } },
          },
        },
      },
    });
    const workspaceIds = memberships.map((m) => m.workspace.id);
    const [roles, tenantRoles, invoices, purchases, seller, buyerOrders, sellerOrders, ledger, payouts, cases, restrictions, tickets, activity] = await Promise.all([
      this.prisma.roleAssignment.findMany({ where: { userId, scopeType: 'GLOBAL', revokedAt: null }, select: { role: { select: { key: true, name: true } } } }),
      this.prisma.roleAssignment.findMany({ where: { userId, scopeType: { not: 'GLOBAL' }, revokedAt: null }, select: { workspaceId: true, role: { select: { key: true } } } }),
      workspaceIds.length ? this.prisma.invoice.findMany({ where: { workspaceId: { in: workspaceIds } }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, workspaceId: true, status: true, currency: true, totalMinor: true, issuedAt: true, createdAt: true } }) : [],
      workspaceIds.length ? this.prisma.creditPurchase.findMany({ where: { workspaceId: { in: workspaceIds }, status: 'SUCCEEDED' }, select: { currency: true, amountMinor: true, credits: true } }) : [],
      this.prisma.sellerProfile.findUnique({ where: { userId }, select: { id: true, displayName: true, status: true, identityStatus: true, businessStatus: true, payoutStatus: true, payoutsEnabled: true, stripeAccountId: true, createdAt: true } }),
      this.prisma.marketplaceOrder.findMany({ where: { buyerId: userId }, select: { status: true, currency: true, amountMinor: true, refundedMinor: true } }),
      this.prisma.marketplaceOrder.findMany({ where: { sellerId: userId }, select: { status: true, currency: true, amountMinor: true, refundedMinor: true } }),
      this.prisma.sellerLedgerEntry.findMany({ where: { sellerId: userId }, select: { currency: true, amountMinor: true, availableAt: true } }),
      this.prisma.sellerPayout.findMany({ where: { sellerId: userId }, orderBy: { createdAt: 'desc' }, take: 10, select: { id: true, status: true, currency: true, amountMinor: true, createdAt: true, paidAt: true } }),
      this.prisma.marketplaceCase.findMany({ where: { OR: [{ buyerId: userId }, { sellerId: userId }] }, orderBy: { createdAt: 'desc' }, take: 20, select: { id: true, kind: true, status: true, buyerId: true, createdAt: true } }),
      this.prisma.userRestriction.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, include: { appeals: { orderBy: { createdAt: 'desc' } } } }),
      this.prisma.supportTicket.findMany({ where: { userId }, orderBy: { updatedAt: 'desc' }, take: 20, select: { id: true, subject: true, category: true, status: true, updatedAt: true } }),
      this.prisma.auditLog.findMany({ where: { OR: [{ actorUserId: userId }, { targetId: userId }] }, orderBy: { createdAt: 'desc' }, take: 25, select: { id: true, eventType: true, actorUserId: true, targetType: true, createdAt: true, reason: true } }),
    ]);

    const paid = (o: { status: string }) => o.status === 'PAID' || o.status === 'PARTIALLY_REFUNDED' || o.status === 'REFUNDED';
    const now = asOf;
    const result = {
      asOf,
      identity: {
        source: 'users',
        id: user.id,
        email: user.email,
        displayName: user.displayName,
        status: user.status,
        deleted: !!user.deletedAt,
        createdAt: user.createdAt,
        // Administrator membership is a separate domain from the customer profile.
        adminRoles: roles.map((r) => r.role),
      },
      workspaces: {
        source: 'workspace_memberships, subscriptions, credit_wallets',
        items: memberships.map((m) => ({
          id: m.workspace.id,
          name: m.workspace.name,
          organization: m.workspace.organization,
          membership: m.status,
          joinedAt: m.joinedAt,
          roles: tenantRoles.filter((r) => r.workspaceId === m.workspace.id).map((r) => r.role.key),
          subscription: m.workspace.subscriptions[0] ?? null,
          creditBalance: m.workspace.creditWallet ? m.workspace.creditWallet.balanceCache.toString() : null,
        })),
      },
      billing: {
        source: 'invoices, credit_purchases',
        recentInvoices: invoices.map((i) => ({ ...i, totalMinor: i.totalMinor.toString() })),
        paidInvoices: byCurrency(invoices.filter((i) => i.status === 'PAID').map((i) => ({ currency: i.currency, amountMinor: i.totalMinor }))),
        creditPurchases: { count: purchases.length, collected: byCurrency(purchases.map((p) => ({ currency: p.currency, amountMinor: p.amountMinor }))) },
      },
      marketplace: {
        source: 'seller_profiles, marketplace_orders, seller_ledger_entries, seller_payouts, marketplace_cases',
        seller: seller ? { ...seller, stripeAccountConnected: !!seller.stripeAccountId, stripeAccountId: undefined } : null,
        purchases: { count: buyerOrders.filter(paid).length, spent: byCurrency(buyerOrders.filter(paid).map((o) => ({ currency: o.currency, amountMinor: o.amountMinor - o.refundedMinor }))) },
        sales: { count: sellerOrders.filter(paid).length, gross: byCurrency(sellerOrders.filter(paid).map((o) => ({ currency: o.currency, amountMinor: o.amountMinor }))) },
        sellerBalance: { total: byCurrency(ledger), available: byCurrency(ledger.filter((l) => l.availableAt <= now)) },
        payouts: payouts.map((p) => ({ ...p, amountMinor: p.amountMinor.toString() })),
        cases: cases.map((c) => ({ ...c, role: c.buyerId === userId ? 'buyer' : 'seller', buyerId: undefined })),
      },
      moderation: {
        source: 'user_restrictions, moderation_appeals',
        systemRestricted: restrictions.some((r) => r.scope === 'SYSTEM' && blocks(r, now)),
        marketplaceRestricted: restrictions.some((r) => r.scope === 'MARKETPLACE' && blocks(r, now)),
        history: restrictions.map((r) => ({ id: r.id, scope: r.scope, action: r.action, state: r.state, severity: r.severity, reason: r.reason, caseId: r.caseId, expiresAt: r.expiresAt, createdAt: r.createdAt, liftedAt: r.liftedAt, liftReason: r.liftReason, blocking: blocks(r, now), appeals: r.appeals.map((a) => ({ id: a.id, status: a.status, createdAt: a.createdAt, decidedAt: a.decidedAt })) })),
      },
      support: { source: 'support_tickets', tickets },
      activity: { source: 'audit_logs', events: activity },
    };
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'customer360.view', targetType: 'user', targetId: userId, requestMeta: meta });
    return result;
  }
}
