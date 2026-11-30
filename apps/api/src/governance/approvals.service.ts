import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';

export type ApprovalItem = {
  source: string;
  kind: string;
  id: string;
  title: string;
  subject: string | null;
  requestedBy: string | null;
  requestedById: string | null;
  requestedAt: Date;
  amount: { value: string; unit: string } | null;
  href: string;
  /** The viewer created this request; an independent reviewer must decide it. */
  selfRequested: boolean;
};

type Source = { key: string; label: string; permission: string; href: string; load: (actorId: string) => Promise<ApprovalItem[]> };

/**
 * Unified Approval Center (V12 cross-platform, Master guide §5). A read-only
 * inbox over the authoritative review queues of this application. Decisions
 * are taken on each domain's own screen and endpoint, which enforce
 * separation of duties, idempotency and audit; this service never changes
 * balances, payouts or states itself. Queues the viewer may not read are
 * reported as not permitted instead of being shown empty.
 */
@Injectable()
export class ApprovalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
  ) {}

  private readonly sources: Source[] = [
    {
      key: 'credit_adjustments',
      label: 'Credit adjustments',
      permission: 'credit.adjust',
      href: '/admin/credits?tab=pending',
      load: async (actorId) => {
        const rows = await this.prisma.creditAdjustment.findMany({ where: { status: 'PENDING_REVIEW', batchId: null }, orderBy: { createdAt: 'asc' }, take: 200, include: { workspace: { select: { name: true } }, requester: { select: { email: true } } } });
        return rows.map((a) => ({ source: 'credit_adjustments', kind: a.reversesAdjustmentId ? 'Credit reversal' : 'Credit adjustment', id: a.id, title: `${a.reasonCode} · ${a.workspace.name}`, subject: a.workspace.name, requestedBy: a.requester.email, requestedById: a.requestedBy, requestedAt: a.createdAt, amount: { value: a.amount.toString(), unit: 'credits' }, href: '/admin/credits?tab=pending', selfRequested: a.requestedBy === actorId }));
      },
    },
    {
      key: 'credit_batches',
      label: 'Bulk credit grants',
      permission: 'credit.adjust',
      href: '/admin/credits/bulk',
      load: async (actorId) => {
        const rows = await this.prisma.creditAdjustmentBatch.findMany({ where: { status: 'PENDING_REVIEW' }, orderBy: { createdAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((b) => ({ source: 'credit_batches', kind: 'Bulk credit grant', id: b.id, title: `${b.reasonCode} · ${b.total} recipients`, subject: `${b.total} workspaces`, requestedBy: people.get(b.requestedBy) ?? b.requestedBy, requestedById: b.requestedBy, requestedAt: b.createdAt, amount: { value: b.amount.mul(b.total).toString(), unit: 'credits' }, href: `/admin/credits/bulk/${b.id}`, selfRequested: b.requestedBy === actorId }));
      },
    },
    {
      key: 'seller_payouts',
      label: 'Vendor payouts',
      permission: 'marketplace.payouts',
      href: '/admin/marketplace/payouts',
      load: async (actorId) => {
        const rows = await this.prisma.sellerPayout.findMany({ where: { status: 'REQUESTED' }, orderBy: { createdAt: 'asc' }, take: 200, include: { seller: { select: { email: true } } } });
        return rows.map((p) => ({ source: 'seller_payouts', kind: 'Vendor payout', id: p.id, title: `Payout to ${p.seller.email}`, subject: p.seller.email, requestedBy: p.seller.email, requestedById: p.sellerId, requestedAt: p.createdAt, amount: { value: p.amountMinor.toString(), unit: `${p.currency} minor units` }, href: '/admin/marketplace/payouts', selfRequested: p.sellerId === actorId }));
      },
    },
    {
      key: 'commission_rules',
      label: 'Commission rates',
      permission: 'marketplace.commission',
      href: '/admin/marketplace/commission?tab=pending',
      load: async (actorId) => {
        const rows = await this.prisma.commissionRule.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'commission_rules', kind: 'Commission rate', id: r.id, title: `${r.scope.toLowerCase()} ${r.targetKey ?? ''} · ${(r.rateBps / 100).toFixed(2)}% · v${r.version}`.replace(/\s+/g, ' '), subject: r.targetKey, requestedBy: people.get(r.requestedBy) ?? r.requestedBy, requestedById: r.requestedBy, requestedAt: r.createdAt, amount: null, href: '/admin/marketplace/commission?tab=pending', selfRequested: r.requestedBy === actorId }));
      },
    },
    {
      key: 'partner_programs',
      label: 'Partner programs',
      permission: 'partner.manage',
      href: '/admin/partners/programs?tab=pending',
      load: async (actorId) => {
        const rows = await this.prisma.referralProgram.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'partner_programs', kind: 'Partner program', id: r.id, title: `${r.name} · ${(r.rateBps / 100).toFixed(2)}% · v${r.version}`, subject: r.kind === 'REFERRAL' ? 'Subscription referral' : 'Marketplace affiliate', requestedBy: people.get(r.requestedBy) ?? r.requestedBy, requestedById: r.requestedBy, requestedAt: r.createdAt, amount: null, href: '/admin/partners/programs?tab=pending', selfRequested: r.requestedBy === actorId }));
      },
    },
    {
      key: 'message_templates',
      label: 'Email templates',
      permission: 'comms.approve',
      href: '/admin/comms/templates?tab=PENDING_APPROVAL',
      load: async (actorId) => {
        const rows = await this.prisma.messageTemplate.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'message_templates', kind: 'Email template', id: r.id, title: `${r.name} · ${r.key} v${r.version}`, subject: r.purpose.toLowerCase(), requestedBy: people.get(r.requestedBy) ?? r.requestedBy, requestedById: r.requestedBy, requestedAt: r.createdAt, amount: null, href: '/admin/comms/templates?tab=PENDING_APPROVAL', selfRequested: r.requestedBy === actorId }));
      },
    },
    {
      key: 'email_campaigns',
      label: 'Email campaigns',
      permission: 'comms.approve',
      href: '/admin/comms/campaigns?tab=PENDING_APPROVAL',
      load: async (actorId) => {
        const rows = await this.prisma.emailCampaign.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'email_campaigns', kind: 'Email campaign', id: r.id, title: r.name, subject: `${r.audienceCount} confirmed subscribers`, requestedBy: people.get(r.requestedBy) ?? r.requestedBy, requestedById: r.requestedBy, requestedAt: r.createdAt, amount: null, href: '/admin/comms/campaigns?tab=PENDING_APPROVAL', selfRequested: r.requestedBy === actorId }));
      },
    },
    {
      key: 'promo_offers',
      label: 'Promo codes',
      permission: 'growth.approve',
      href: '/admin/growth/promos?tab=PENDING_APPROVAL',
      load: async (actorId) => {
        const rows = await this.prisma.promoOffer.findMany({ where: { status: 'PENDING_APPROVAL' }, orderBy: { createdAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.requestedBy))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'promo_offers', kind: 'Promo code', id: r.id, title: `${r.code} · ${r.percentOffBps !== null ? `${(r.percentOffBps / 100).toFixed(2)}% off` : `${r.amountOffMinor} ${r.currency} minor units off`} · ${r.duration.toLowerCase()}`, subject: r.name, requestedBy: people.get(r.requestedBy) ?? r.requestedBy, requestedById: r.requestedBy, requestedAt: r.createdAt, amount: null, href: '/admin/growth/promos?tab=PENDING_APPROVAL', selfRequested: r.requestedBy === actorId }));
      },
    },
    {
      key: 'partner_applications',
      label: 'Partner applications',
      permission: 'partner.manage',
      href: '/admin/partners/directory?tab=APPLIED',
      load: async (actorId) => {
        const rows = await this.prisma.partnerAccount.findMany({ where: { status: 'APPLIED' }, orderBy: { createdAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'partner_applications', kind: 'Partner application', id: r.id, title: `${r.displayName} · ${r.country}`, subject: people.get(r.userId) ?? null, requestedBy: people.get(r.userId) ?? r.userId, requestedById: r.userId, requestedAt: r.createdAt, amount: null, href: '/admin/partners/directory?tab=APPLIED', selfRequested: r.userId === actorId }));
      },
    },
    {
      key: 'content_revisions',
      label: 'Content revisions',
      permission: 'cms.publish',
      href: '/admin/content/revisions?tab=review',
      load: async (actorId) => {
        const rows = await this.prisma.contentRevision.findMany({ where: { state: 'IN_REVIEW' }, orderBy: { submittedAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.createdBy))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'content_revisions', kind: 'Content revision', id: r.id, title: `${r.title} · v${r.version}`, subject: r.kind.toLowerCase().replace('_', ' '), requestedBy: people.get(r.createdBy) ?? r.createdBy, requestedById: r.createdBy, requestedAt: r.submittedAt ?? r.updatedAt, amount: null, href: '/admin/content/revisions?tab=review', selfRequested: r.createdBy === actorId }));
      },
    },
    {
      key: 'content_purges',
      label: 'Content purges',
      permission: 'cms.purge',
      href: '/admin/content/trash?tab=purge',
      load: async (actorId) => {
        const rows = await this.prisma.contentTrashItem.findMany({ where: { purgeRequestedAt: { not: null }, purgedAt: null, restoredAt: null }, orderBy: { purgeRequestedAt: 'asc' }, take: 200 });
        const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.purgeRequestedBy!))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
        return rows.map((r) => ({ source: 'content_purges', kind: r.legalHold ? 'Content purge (legal hold)' : 'Content purge', id: r.id, title: r.title, subject: r.kind.toLowerCase().replace('_', ' '), requestedBy: people.get(r.purgeRequestedBy!) ?? r.purgeRequestedBy, requestedById: r.purgeRequestedBy, requestedAt: r.purgeRequestedAt!, amount: null, href: '/admin/content/trash?tab=purge', selfRequested: r.purgeRequestedBy === actorId }));
      },
    },
    {
      key: 'seller_verification',
      label: 'Seller verification',
      permission: 'marketplace.manage',
      href: '/admin/marketplace/verification',
      load: async (actorId) => {
        const rows = await this.prisma.sellerVerificationCase.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, take: 200, include: { seller: { select: { displayName: true, userId: true, user: { select: { email: true } } } } } });
        return rows.map((c) => ({ source: 'seller_verification', kind: `Seller ${c.kind.toLowerCase()} check`, id: c.id, title: `${c.seller.displayName} · ${c.kind.toLowerCase()}`, subject: c.seller.user.email, requestedBy: c.seller.user.email, requestedById: c.seller.userId, requestedAt: c.createdAt, amount: null, href: '/admin/marketplace/verification', selfRequested: c.seller.userId === actorId }));
      },
    },
    {
      key: 'listing_review',
      label: 'Listing review',
      permission: 'marketplace.manage',
      href: '/admin/marketplace/listings',
      load: async (actorId) => {
        const rows = await this.prisma.marketplaceListing.findMany({ where: { status: 'PENDING_REVIEW' }, orderBy: { submittedAt: 'asc' }, take: 200, select: { id: true, title: true, sellerId: true, submittedAt: true, createdAt: true, askingPriceMinor: true, currency: true, seller: { select: { email: true } } } });
        return rows.map((l) => ({ source: 'listing_review', kind: 'Listing review', id: l.id, title: l.title, subject: l.seller.email, requestedBy: l.seller.email, requestedById: l.sellerId, requestedAt: l.submittedAt ?? l.createdAt, amount: { value: l.askingPriceMinor.toString(), unit: `${l.currency} minor units` }, href: '/admin/marketplace/listings', selfRequested: l.sellerId === actorId }));
      },
    },
    {
      key: 'marketplace_cases',
      label: 'Refunds & disputes',
      permission: 'marketplace.manage',
      href: '/admin/marketplace/transactions',
      load: async (actorId) => {
        const rows = await this.prisma.marketplaceCase.findMany({ where: { status: { in: ['OPEN', 'UNDER_REVIEW'] } }, orderBy: { createdAt: 'asc' }, take: 200, include: { buyer: { select: { email: true } }, order: { select: { currency: true } } } });
        return rows.map((c) => ({ source: 'marketplace_cases', kind: c.kind === 'REFUND' ? 'Refund request' : c.kind === 'DISPUTE' ? 'Dispute' : 'Reported issue', id: c.id, title: c.reason, subject: c.buyer.email, requestedBy: c.buyer.email, requestedById: c.buyerId, requestedAt: c.createdAt, amount: c.requestedAmountMinor != null ? { value: c.requestedAmountMinor.toString(), unit: `${c.order?.currency ?? ''} minor units`.trim() } : null, href: '/admin/marketplace/transactions', selfRequested: c.buyerId === actorId || c.sellerId === actorId }));
      },
    },
    {
      key: 'moderation_appeals',
      label: 'Moderation appeals',
      permission: 'user.read',
      href: '/admin/moderation/appeals',
      load: async (actorId) => {
        const rows = await this.prisma.moderationAppeal.findMany({ where: { status: 'OPEN' }, orderBy: { createdAt: 'asc' }, take: 200, include: { restriction: { select: { scope: true, action: true, createdById: true } } } });
        const users = rows.length ? await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, email: true } }) : [];
        const email = new Map(users.map((u) => [u.id, u.email]));
        return rows.map((a) => ({ source: 'moderation_appeals', kind: `Appeal of ${a.restriction.scope.toLowerCase()} ${a.restriction.action.toLowerCase()}`, id: a.id, title: a.message.slice(0, 120), subject: email.get(a.userId) ?? null, requestedBy: email.get(a.userId) ?? null, requestedById: a.userId, requestedAt: a.createdAt, amount: null, href: '/admin/moderation/appeals', selfRequested: a.restriction.createdById === actorId || a.userId === actorId }));
      },
    },
  ];

  async inbox(actorId: string) {
    await this.rbac.assertGlobalPermission(actorId, 'user.read');
    const asOf = new Date();
    const queues = await Promise.all(
      this.sources.map(async (s) => {
        if (!(await this.rbac.hasPermission(actorId, s.permission))) return { key: s.key, label: s.label, href: s.href, permitted: false, count: null, oldest: null, items: [] as ApprovalItem[] };
        const items = await s.load(actorId);
        return { key: s.key, label: s.label, href: s.href, permitted: true, count: items.length, oldest: items.reduce<Date | null>((o, i) => (!o || i.requestedAt < o ? i.requestedAt : o), null), items };
      }),
    );
    const items = queues.flatMap((q) => q.items).sort((a, b) => a.requestedAt.getTime() - b.requestedAt.getTime());
    return { asOf, queues: queues.map(({ items: _items, ...q }) => q), items };
  }
}
