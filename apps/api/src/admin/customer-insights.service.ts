import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';

type Money = { currency: string; amountMinor: string };
const PAID: Prisma.MarketplaceOrderWhereInput['status'] = { in: ['PAID', 'PARTIALLY_REFUNDED', 'REFUNDED'] };

/**
 * Read-only customer views for Super Admin V12 (Customer & Marketplace Users,
 * Support & Disputes). Amounts stay in integer minor units per currency and
 * are never summed across currencies.
 */
@Injectable()
export class CustomerInsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
  ) {}

  /** Marketplace Buyers: everyone who has placed an order, with spend per currency. */
  async buyers(actorId: string, q?: string) {
    await this.rbac.assertGlobalPermission(actorId, 'user.read');
    const term = q?.trim().slice(0, 100);
    const userWhere: Prisma.UserWhereInput | undefined = term ? { OR: [{ email: { contains: term, mode: 'insensitive' } }, { displayName: { contains: term, mode: 'insensitive' } }] } : undefined;
    const [all, paid, cases] = await Promise.all([
      this.prisma.marketplaceOrder.groupBy({ by: ['buyerId'], where: userWhere ? { buyer: userWhere } : {}, _count: true, _max: { createdAt: true }, orderBy: { _max: { createdAt: 'desc' } }, take: 300 }),
      this.prisma.marketplaceOrder.groupBy({ by: ['buyerId', 'currency'], where: { status: PAID, ...(userWhere ? { buyer: userWhere } : {}) }, _count: true, _sum: { amountMinor: true, refundedMinor: true } }),
      this.prisma.marketplaceCase.groupBy({ by: ['buyerId'], where: { status: { in: ['OPEN', 'UNDER_REVIEW'] } }, _count: true }),
    ]);
    const users = await this.prisma.user.findMany({ where: { id: { in: all.map((r) => r.buyerId) } }, select: { id: true, email: true, displayName: true, status: true, createdAt: true } });
    return all.map((r) => {
      const mine = paid.filter((p) => p.buyerId === r.buyerId);
      return {
        user: users.find((u) => u.id === r.buyerId) ?? { id: r.buyerId, email: null, displayName: null, status: null, createdAt: null },
        orders: r._count,
        paidOrders: mine.reduce((n, p) => n + p._count, 0),
        spend: mine.map((p): Money => ({ currency: p.currency, amountMinor: String(p._sum.amountMinor ?? 0n) })),
        refunded: mine.filter((p) => (p._sum.refundedMinor ?? 0n) > 0n).map((p): Money => ({ currency: p.currency, amountMinor: String(p._sum.refundedMinor ?? 0n) })),
        openCases: cases.find((c) => c.buyerId === r.buyerId)?._count ?? 0,
        lastOrderAt: r._max.createdAt,
      };
    });
  }

  /** Customer Activity & Data Requests: workspace data exports and privacy enquiries. */
  async dataRequests(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, 'user.read');
    const [exports, privacy] = await Promise.all([
      this.prisma.dataExportRequest.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { id: true, status: true, sizeBytes: true, error: true, createdAt: true, completedAt: true, expiresAt: true, workspace: { select: { id: true, name: true } }, requester: { select: { id: true, email: true } } },
      }),
      this.prisma.contactSubmission.findMany({ where: { topic: 'PRIVACY' }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, name: true, email: true, status: true, createdAt: true, handledAt: true } }),
    ]);
    return { exports: exports.map((e) => ({ ...e, sizeBytes: e.sizeBytes === null ? null : Number(e.sizeBytes) })), privacy };
  }

  /**
   * Billing Disputes: card disputes on subscription and credit payments, from
   * Stripe webhooks. Marketplace order disputes are cases (Marketplace Disputes).
   */
  async billingDisputes(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, 'billing.read');
    const [events, credit] = await Promise.all([
      this.prisma.webhookEvent.findMany({ where: { provider: 'stripe', eventType: { startsWith: 'charge.dispute.' } }, orderBy: { receivedAt: 'desc' }, take: 200, select: { id: true, eventType: true, providerEventId: true, status: true, receivedAt: true } }),
      this.prisma.auditLog.findMany({ where: { eventType: 'credit.purchase.disputed' }, orderBy: { createdAt: 'desc' }, take: 200, select: { id: true, targetId: true, workspaceId: true, createdAt: true } }),
    ]);
    const purchases = await this.prisma.creditPurchase.findMany({ where: { id: { in: credit.map((c) => c.targetId).filter((x): x is string => !!x) } }, select: { id: true, providerPaymentId: true, amountMinor: true, currency: true, credits: true, status: true, workspace: { select: { id: true, name: true } } } });
    return {
      creditPurchases: credit.map((c) => {
        const p = purchases.find((x) => x.id === c.targetId);
        return { at: c.createdAt, purchaseId: c.targetId, workspace: p?.workspace ?? null, providerPaymentId: p?.providerPaymentId ?? null, amountMinor: p ? String(p.amountMinor) : null, currency: p?.currency ?? null, credits: p?.credits.toString() ?? null, status: p?.status ?? null };
      }),
      events,
      openMarketplaceDisputes: await this.prisma.marketplaceCase.count({ where: { kind: 'DISPUTE', status: { in: ['OPEN', 'UNDER_REVIEW'] } } }),
    };
  }
}
