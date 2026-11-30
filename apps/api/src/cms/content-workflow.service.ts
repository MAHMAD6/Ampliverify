import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ContentRevisionState, Prisma, PublishStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { JobsService } from '../jobs/jobs.service';
import { ContentStorageService } from '../storage/content-storage.service';
import { AuthenticatedActor } from '../common/types/actor.type';
import { RequestMeta } from '../common/types/request-meta.type';
import { assertStepUp } from '../common/utils/step-up';

export type ArticleKind = 'BLOG' | 'GUIDE' | 'HELP' | 'CASE_STUDY';
export type TrashKind = ArticleKind | 'JOB';
export const ARTICLE_KINDS: ArticleKind[] = ['BLOG', 'GUIDE', 'HELP', 'CASE_STUDY'];
export const PUBLISH_PERMISSION = 'cms.publish';
export const PURGE_PERMISSION = 'cms.purge';

/** Fields a revision carries besides title and body (stored as JSON). */
export type RevisionFields = { excerpt?: string | null; seoTitle?: string | null; metaDescription?: string | null; featuredMediaId?: string | null; customerName?: string; industry?: string | null; results?: { label: string; value: string }[] };
export const REVISION_FIELD_KEYS = ['excerpt', 'seoTitle', 'metaDescription', 'featuredMediaId', 'customerName', 'industry', 'results'] as const;
const OPEN_STATES: ContentRevisionState[] = ['DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'REJECTED'];
const PUBLIC_PATH: Record<ArticleKind, string> = { BLOG: '/blog', GUIDE: '/guides', HELP: '/help', CASE_STUDY: '/case-studies' };
const MEDIA_REF = /\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

type LiveRow = Record<string, unknown> & { id: string; title: string; slug: string; bodyRef: string; status: PublishStatus; publishedAt: Date | null };

export const mediaIdsIn = (...texts: (string | null | undefined)[]) => {
  const ids = new Set<string>();
  for (const t of texts) for (const m of (t ?? '').matchAll(MEDIA_REF)) ids.add(m[1].toLowerCase());
  return [...ids];
};

/**
 * Content workflow (V12 WP5; Business Rules §9): draft → review → approved →
 * scheduled/published → archived/trash, with revision history. Edits to a
 * published article become a draft revision and the live version keeps
 * serving until a revision is published (AT-051, AT-052). Trash keeps the
 * item and its history; restore is audited (AT-053, AT-054); permanent purge
 * needs a request, a different administrator with the purge permission and
 * step-up MFA, and is refused under legal hold (AT-055).
 */
@Injectable()
export class ContentWorkflowService implements OnModuleInit {
  private readonly log = new Logger(ContentWorkflowService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
    private readonly storage: ContentStorageService,
    private readonly config: ConfigService,
  ) {}

  onModuleInit() {
    this.jobs.registerPeriodic('cms.revisions.publish', 60_000, async () => void (await this.publishDue()));
  }

  private table(kind: ArticleKind) {
    return ({ BLOG: this.prisma.blogPost, GUIDE: this.prisma.guide, HELP: this.prisma.helpArticle, CASE_STUDY: this.prisma.caseStudy })[kind] as unknown as {
      findUnique: (a: object) => Promise<LiveRow | null>;
      findMany: (a: object) => Promise<LiveRow[]>;
      update: (a: object) => Promise<LiveRow>;
      delete: (a: object) => Promise<unknown>;
    };
  }

  private async live(kind: ArticleKind, id: string) {
    const row = await this.table(kind).findUnique({ where: { id } });
    if (!row) throw new NotFoundException({ code: 'CONTENT_NOT_FOUND', message: 'Content not found.' });
    return row;
  }

  async canPublish(userId: string) {
    return this.rbac.hasPermission(userId, PUBLISH_PERMISSION);
  }

  /** Live values of the revisable fields, in revision form. */
  liveFields(kind: ArticleKind, row: LiveRow): RevisionFields {
    if (kind === 'CASE_STUDY') return { excerpt: (row.summary as string | null) ?? null, seoTitle: (row.seoTitle as string | null) ?? null, metaDescription: (row.metaDescription as string | null) ?? null, featuredMediaId: (row.coverMediaId as string | null) ?? null, customerName: row.customerName as string, industry: (row.industry as string | null) ?? null, results: (row.resultsJson as RevisionFields['results']) ?? [] };
    return { excerpt: (row.excerpt as string | null) ?? null, seoTitle: (row.seoTitle as string | null) ?? null, metaDescription: (row.metaDescription as string | null) ?? null, ...(kind === 'BLOG' || kind === 'GUIDE' ? { featuredMediaId: (row.featuredMediaId as string | null) ?? null } : {}) };
  }

  private rowData(kind: ArticleKind, title: string, f: RevisionFields) {
    const data: Record<string, unknown> = { title, seoTitle: f.seoTitle ?? null, metaDescription: f.metaDescription ?? null };
    if (kind === 'CASE_STUDY') Object.assign(data, { summary: f.excerpt ?? null, coverMediaId: f.featuredMediaId ?? null, customerName: f.customerName, industry: f.industry ?? null, resultsJson: f.results ?? Prisma.DbNull });
    else {
      data.excerpt = f.excerpt ?? null;
      if (kind === 'BLOG' || kind === 'GUIDE') data.featuredMediaId = f.featuredMediaId ?? null;
    }
    return data;
  }

  /** Media references of one owner (an article's live body, or a revision body). */
  async setMediaRefs(ownerKind: string, ownerId: string, body: string | null, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const ids = mediaIdsIn(body);
    const existing = ids.length ? (await tx.mediaAsset.findMany({ where: { id: { in: ids } }, select: { id: true } })).map((m) => m.id) : [];
    await tx.contentMediaRef.deleteMany({ where: { ownerKind, ownerId } });
    if (existing.length) await tx.contentMediaRef.createMany({ data: existing.map((mediaId) => ({ mediaId, ownerKind, ownerId })), skipDuplicates: true });
  }

  private async nextVersion(kind: string, contentId: string, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const last = await tx.contentRevision.findFirst({ where: { kind, contentId }, orderBy: { version: 'desc' }, select: { version: true } });
    return (last?.version ?? 0) + 1;
  }

  /** Records the version that just went live directly (first publish of a new article). */
  async snapshotPublished(kind: ArticleKind, contentId: string, actorId: string) {
    const row = await this.live(kind, contentId);
    const body = (await this.storage.readText(row.bodyRef)) ?? '';
    const id = randomUUID();
    const bodyRef = `cms/revisions/${id}.md`;
    await this.storage.writeText(bodyRef, body);
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`content:${contentId}`}))`;
      await tx.contentRevision.updateMany({ where: { kind, contentId, state: 'PUBLISHED' }, data: { state: 'SUPERSEDED' } });
      await tx.contentRevision.create({ data: { id, kind, contentId, version: await this.nextVersion(kind, contentId, tx), state: 'PUBLISHED', title: row.title, bodyRef, fields: this.liveFields(kind, row) as Prisma.InputJsonObject, createdBy: actorId, publishedAt: new Date(), publishedBy: actorId } });
    });
    await this.setMediaRefs(kind, contentId, body);
    await this.invalidate(kind, row.slug);
  }

  /** The open (unpublished) revision of an article, if any. */
  openRevision(kind: ArticleKind, contentId: string) {
    return this.prisma.contentRevision.findFirst({ where: { kind, contentId, state: { in: OPEN_STATES } }, orderBy: { version: 'desc' } });
  }

  async revisionWithBody(id: string) {
    const r = await this.prisma.contentRevision.findUnique({ where: { id } });
    if (!r) throw new NotFoundException({ code: 'REVISION_NOT_FOUND', message: 'Revision not found.' });
    return { ...r, body: (await this.storage.readText(r.bodyRef)) ?? '' };
  }

  /**
   * Saves edits to a published article as its open draft revision; the live
   * row is not touched (AT-052). Editing a revision under review or approved
   * sends it back to draft.
   */
  async saveDraft(actorId: string, kind: ArticleKind, contentId: string, input: { title?: string; body?: string } & RevisionFields, meta?: RequestMeta) {
    const row = await this.live(kind, contentId);
    const open = await this.openRevision(kind, contentId);
    const baseFields = open ? (open.fields as RevisionFields) : this.liveFields(kind, row);
    const fields: RevisionFields = { ...baseFields };
    for (const k of REVISION_FIELD_KEYS) if (input[k] !== undefined) (fields as Record<string, unknown>)[k] = input[k];
    const title = input.title?.trim() || open?.title || row.title;
    const body = input.body ?? (open ? await this.storage.readText(open.bodyRef) : await this.storage.readText(row.bodyRef)) ?? '';
    const id = open?.id ?? randomUUID();
    const bodyRef = open?.bodyRef ?? `cms/revisions/${id}.md`;
    await this.storage.writeText(bodyRef, body);
    const rev = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`content:${contentId}`}))`;
      if (open) {
        return tx.contentRevision.update({ where: { id }, data: { title, fields: fields as Prisma.InputJsonObject, state: 'DRAFT', submittedAt: null, reviewedBy: null, reviewedAt: null, reviewNote: null, scheduledFor: null } });
      }
      return tx.contentRevision.create({ data: { id, kind, contentId, version: await this.nextVersion(kind, contentId, tx), state: 'DRAFT', title, bodyRef, fields: fields as Prisma.InputJsonObject, createdBy: actorId } });
    });
    await this.setMediaRefs('REVISION', rev.id, body);
    if (!open) await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.revision.create', targetType: kind.toLowerCase(), targetId: contentId, afterState: { revisionId: rev.id, version: rev.version }, requestMeta: meta });
    return rev;
  }

  // ── Review queue ────────────────────────────────────────────────────────

  private async guardManage(userId: string) {
    await this.rbac.assertGlobalPermission(userId, 'cms.manage');
  }

  async list(actorId: string, filters: { state?: string; kind?: string; contentId?: string }) {
    await this.guardManage(actorId);
    const where: Prisma.ContentRevisionWhereInput = {};
    if (filters.state === 'open') where.state = { in: OPEN_STATES };
    else if (filters.state && (Object.values(ContentRevisionState) as string[]).includes(filters.state)) where.state = filters.state as ContentRevisionState;
    if (filters.kind && (ARTICLE_KINDS as string[]).includes(filters.kind)) where.kind = filters.kind;
    if (filters.contentId && /^[0-9a-f-]{36}$/i.test(filters.contentId)) where.contentId = filters.contentId;
    const rows = await this.prisma.contentRevision.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 300 });
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.createdBy, r.reviewedBy, r.publishedBy].filter((x): x is string => !!x)))] } }, select: { id: true, email: true, displayName: true } })).map((u) => [u.id, u]));
    const live = new Map<string, { slug: string; status: PublishStatus; title: string }>();
    for (const k of ARTICLE_KINDS) {
      const ids = rows.filter((r) => r.kind === k).map((r) => r.contentId);
      if (ids.length) for (const row of await this.table(k).findMany({ where: { id: { in: ids } } })) live.set(`${k}:${row.id}`, { slug: row.slug, status: row.status, title: row.title });
    }
    return rows.map((r) => ({ ...r, author: people.get(r.createdBy) ?? null, reviewer: r.reviewedBy ? people.get(r.reviewedBy) ?? null : null, publisher: r.publishedBy ? people.get(r.publishedBy) ?? null : null, live: live.get(`${r.kind}:${r.contentId}`) ?? null }));
  }

  async get(actorId: string, id: string) {
    await this.guardManage(actorId);
    return this.revisionWithBody(id);
  }

  private async transition(id: string, from: ContentRevisionState[], data: Prisma.ContentRevisionUpdateManyMutationInput, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const moved = await tx.contentRevision.updateMany({ where: { id, state: { in: from } }, data });
    if (moved.count !== 1) throw new ConflictException({ code: 'REVISION_WRONG_STATE', message: 'This revision is not in a state that allows that action.' });
  }

  async submit(actorId: string, id: string, meta?: RequestMeta) {
    await this.guardManage(actorId);
    const r = await this.revisionWithBody(id);
    await this.transition(id, ['DRAFT', 'REJECTED'], { state: 'IN_REVIEW', submittedAt: new Date(), reviewNote: null });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.revision.submit', targetType: r.kind.toLowerCase(), targetId: r.contentId, afterState: { revisionId: id, version: r.version }, requestMeta: meta });
    return this.revisionWithBody(id);
  }

  async review(actorId: string, id: string, approve: boolean, note: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, PUBLISH_PERMISSION);
    const r = await this.revisionWithBody(id);
    await this.transition(id, ['IN_REVIEW'], { state: approve ? 'APPROVED' : 'REJECTED', reviewedBy: actorId, reviewedAt: new Date(), reviewNote: note.trim() });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: approve ? 'content.revision.approve' : 'content.revision.reject', targetType: r.kind.toLowerCase(), targetId: r.contentId, afterState: { revisionId: id, version: r.version, selfReviewed: r.createdBy === actorId }, reason: note, requestMeta: meta });
    return this.revisionWithBody(id);
  }

  /** Publishes an approved revision now, or schedules it. */
  async publish(actorId: string, id: string, scheduledFor: string | null | undefined, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, PUBLISH_PERMISSION);
    const r = await this.revisionWithBody(id);
    if (scheduledFor) {
      const at = new Date(scheduledFor);
      if (Number.isNaN(at.getTime()) || at.getTime() < Date.now() + 30_000) throw new BadRequestException({ code: 'SCHEDULE_INVALID', message: 'Choose a publication time in the future.' });
      await this.transition(id, ['APPROVED'], { state: 'SCHEDULED', scheduledFor: at });
      await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.revision.schedule', targetType: r.kind.toLowerCase(), targetId: r.contentId, afterState: { revisionId: id, scheduledFor: at.toISOString() }, requestMeta: meta });
      return this.revisionWithBody(id);
    }
    await this.applyRevision(id, ['APPROVED', 'SCHEDULED'], actorId, meta);
    return this.revisionWithBody(id);
  }

  /** Makes a revision the live version: the previous published revision is superseded. */
  private async applyRevision(id: string, from: ContentRevisionState[], actorId: string, meta?: RequestMeta) {
    const r = await this.revisionWithBody(id);
    const kind = r.kind as ArticleKind;
    const row = await this.live(kind, r.contentId);
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`content:${r.contentId}`}))`;
      await this.transition(id, from, { state: 'PUBLISHED', publishedAt: now, publishedBy: actorId }, tx);
      await tx.contentRevision.updateMany({ where: { kind, contentId: r.contentId, state: 'PUBLISHED', id: { not: id } }, data: { state: 'SUPERSEDED' } });
      const t = ({ BLOG: tx.blogPost, GUIDE: tx.guide, HELP: tx.helpArticle, CASE_STUDY: tx.caseStudy })[kind] as unknown as { update: (a: object) => Promise<unknown> };
      await t.update({ where: { id: r.contentId }, data: { ...this.rowData(kind, r.title, r.fields as RevisionFields), status: 'PUBLISHED', publishedAt: row.publishedAt && row.status === 'PUBLISHED' ? row.publishedAt : now, updatedAt: now } });
      await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.revision.publish', targetType: kind.toLowerCase(), targetId: r.contentId, beforeState: { title: row.title }, afterState: { revisionId: id, version: r.version, title: r.title }, requestMeta: meta }, tx);
    });
    // The live body changes only once the revision is recorded as published.
    await this.storage.writeText(row.bodyRef, r.body);
    await this.setMediaRefs(kind, r.contentId, r.body);
    await this.prisma.contentMediaRef.deleteMany({ where: { ownerKind: 'REVISION', ownerId: id } });
    await this.invalidate(kind, row.slug);
  }

  async publishDue() {
    const due = await this.prisma.contentRevision.findMany({ where: { state: 'SCHEDULED', scheduledFor: { lte: new Date() } }, take: 50 });
    for (const r of due) {
      try {
        await this.applyRevision(r.id, ['SCHEDULED'], r.reviewedBy ?? r.createdBy);
      } catch (e) {
        this.log.warn(`Scheduled revision ${r.id} not published: ${(e as Error).message}`);
      }
    }
    return due.length;
  }

  /** Starts a new draft from an earlier published version (revision restore). */
  async restoreRevision(actorId: string, id: string, meta?: RequestMeta) {
    await this.guardManage(actorId);
    const r = await this.revisionWithBody(id);
    if (r.state !== 'SUPERSEDED' && r.state !== 'PUBLISHED') throw new BadRequestException({ code: 'NOT_RESTORABLE', message: 'Only earlier published versions can be restored.' });
    if (await this.openRevision(r.kind as ArticleKind, r.contentId)) throw new ConflictException({ code: 'OPEN_REVISION_EXISTS', message: 'Finish or discard the open draft first.' });
    const draft = await this.saveDraft(actorId, r.kind as ArticleKind, r.contentId, { title: r.title, body: r.body, ...(r.fields as RevisionFields) }, meta);
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.revision.restore', targetType: r.kind.toLowerCase(), targetId: r.contentId, afterState: { fromRevision: id, fromVersion: r.version, draftId: draft.id }, requestMeta: meta });
    return draft;
  }

  async discard(actorId: string, id: string, meta?: RequestMeta) {
    await this.guardManage(actorId);
    const r = await this.revisionWithBody(id);
    await this.transition(id, OPEN_STATES, { state: 'SUPERSEDED', reviewNote: 'Discarded' });
    await this.prisma.contentMediaRef.deleteMany({ where: { ownerKind: 'REVISION', ownerId: id } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.revision.discard', targetType: r.kind.toLowerCase(), targetId: r.contentId, afterState: { revisionId: id }, requestMeta: meta });
    return { id, discarded: true };
  }

  /** Asks the web app to refresh cached public pages (no-op until WEB_REVALIDATE_URL and REVALIDATE_SECRET are set). */
  async invalidate(kind: ArticleKind, slug: string) {
    const url = this.config.get<string>('WEB_REVALIDATE_URL');
    const secret = this.config.get<string>('REVALIDATE_SECRET');
    if (!url || !secret) return false;
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-revalidate-secret': secret }, body: JSON.stringify({ paths: [PUBLIC_PATH[kind], `${PUBLIC_PATH[kind]}/${slug}`] }), signal: AbortSignal.timeout(5000) });
      return res.ok;
    } catch (e) {
      this.log.warn(`Public cache invalidation failed: ${(e as Error).message}`);
      return false;
    }
  }

  // ── Trash & recovery ────────────────────────────────────────────────────

  activeTrash(kind: TrashKind, ids?: string[]) {
    return this.prisma.contentTrashItem.findMany({ where: { kind, restoredAt: null, purgedAt: null, ...(ids ? { contentId: { in: ids } } : {}) }, select: { contentId: true } });
  }

  async trashedIds(kind: TrashKind) {
    return new Set((await this.activeTrash(kind)).map((t) => t.contentId));
  }

  async moveToTrash(actorId: string, kind: TrashKind, contentId: string, title: string, previousStatus: string, reason?: string, meta?: RequestMeta) {
    if ((await this.activeTrash(kind, [contentId])).length) throw new ConflictException({ code: 'ALREADY_IN_TRASH', message: 'This item is already in the trash.' });
    const item = await this.prisma.contentTrashItem.create({ data: { kind, contentId, title, previousStatus, reason: reason ?? null, trashedBy: actorId } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.trash', targetType: kind.toLowerCase(), targetId: contentId, beforeState: { status: previousStatus }, afterState: { trashId: item.id }, reason, requestMeta: meta });
    return item;
  }

  async trash(actorId: string, filters: { kind?: string; state?: string }) {
    await this.guardManage(actorId);
    const where: Prisma.ContentTrashItemWhereInput = filters.state === 'history' ? { OR: [{ restoredAt: { not: null } }, { purgedAt: { not: null } }] } : { restoredAt: null, purgedAt: null, ...(filters.state === 'hold' ? { legalHold: true } : filters.state === 'purge' ? { purgeRequestedAt: { not: null } } : {}) };
    if (filters.kind && [...ARTICLE_KINDS, 'JOB'].includes(filters.kind)) where.kind = filters.kind;
    const rows = await this.prisma.contentTrashItem.findMany({ where, orderBy: { trashedAt: 'desc' }, take: 500 });
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.trashedBy, r.purgeRequestedBy, r.legalHoldBy, r.restoredBy, r.purgedBy].filter((x): x is string => !!x)))] } }, select: { id: true, email: true } })).map((u) => [u.id, u.email]));
    return rows.map((r) => ({ ...r, trashedByEmail: people.get(r.trashedBy) ?? null, purgeRequestedByEmail: r.purgeRequestedBy ? people.get(r.purgeRequestedBy) ?? null : null, legalHoldByEmail: r.legalHoldBy ? people.get(r.legalHoldBy) ?? null : null }));
  }

  private async trashItem(id: string) {
    const t = await this.prisma.contentTrashItem.findUnique({ where: { id } });
    if (!t) throw new NotFoundException({ code: 'TRASH_ITEM_NOT_FOUND', message: 'Trash item not found.' });
    if (t.restoredAt || t.purgedAt) throw new ConflictException({ code: 'TRASH_ITEM_CLOSED', message: 'This item has already been restored or purged.' });
    return t;
  }

  /** Restores the item as it was (published items come back as drafts and are republished deliberately). */
  async restore(actorId: string, id: string, meta?: RequestMeta) {
    await this.guardManage(actorId);
    const t = await this.trashItem(id);
    const status = t.previousStatus === 'PUBLISHED' ? 'DRAFT' : t.previousStatus;
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.contentTrashItem.updateMany({ where: { id, restoredAt: null, purgedAt: null }, data: { restoredAt: new Date(), restoredBy: actorId } });
      if (moved.count !== 1) throw new ConflictException({ code: 'TRASH_ITEM_CLOSED', message: 'This item has already been restored or purged.' });
      if (t.kind === 'JOB') await tx.jobOpening.update({ where: { id: t.contentId }, data: { status: status as 'DRAFT' | 'CLOSED' | 'ARCHIVED' } });
      else {
        const table = ({ BLOG: tx.blogPost, GUIDE: tx.guide, HELP: tx.helpArticle, CASE_STUDY: tx.caseStudy })[t.kind as ArticleKind] as unknown as { update: (a: object) => Promise<unknown> };
        await table.update({ where: { id: t.contentId }, data: { status } });
      }
      await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.restore', targetType: t.kind.toLowerCase(), targetId: t.contentId, afterState: { trashId: id, status }, requestMeta: meta }, tx);
    });
    return { id, restored: true, status };
  }

  async setLegalHold(actorId: string, id: string, hold: boolean, reason: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actorId, PURGE_PERMISSION);
    const t = await this.trashItem(id);
    await this.prisma.contentTrashItem.update({ where: { id }, data: { legalHold: hold, legalHoldReason: reason.trim(), legalHoldBy: actorId } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: hold ? 'content.legal_hold.set' : 'content.legal_hold.clear', targetType: t.kind.toLowerCase(), targetId: t.contentId, reason, requestMeta: meta });
    return { id, legalHold: hold };
  }

  async requestPurge(actorId: string, id: string, reason: string, meta?: RequestMeta) {
    await this.guardManage(actorId);
    const t = await this.trashItem(id);
    if (t.legalHold) throw new ForbiddenException({ code: 'LEGAL_HOLD', message: 'This item is under legal hold and cannot be purged.' });
    if (t.purgeRequestedAt) throw new ConflictException({ code: 'PURGE_ALREADY_REQUESTED', message: 'A purge has already been requested.' });
    await this.prisma.contentTrashItem.update({ where: { id }, data: { purgeRequestedBy: actorId, purgeRequestedAt: new Date(), purgeReason: reason.trim() } });
    await this.audit.record({ actorUserId: actorId, actorRole: 'admin', action: 'content.purge.request', targetType: t.kind.toLowerCase(), targetId: t.contentId, reason, requestMeta: meta });
    return { id, purgeRequested: true };
  }

  /** Permanent deletion by a second, privileged administrator; refused under legal hold (AT-055). */
  async purge(actor: AuthenticatedActor, id: string, meta?: RequestMeta) {
    await this.rbac.assertGlobalPermission(actor.userId, PURGE_PERMISSION);
    const t = await this.trashItem(id);
    if (t.legalHold) throw new ForbiddenException({ code: 'LEGAL_HOLD', message: 'This item is under legal hold and cannot be purged.' });
    if (!t.purgeRequestedBy) throw new ConflictException({ code: 'PURGE_NOT_REQUESTED', message: 'A content administrator must request the purge first.' });
    if (t.purgeRequestedBy === actor.userId) throw new ForbiddenException({ code: 'SELF_APPROVAL_NOT_ALLOWED', message: 'A different administrator must carry out the purge.' });
    assertStepUp(actor);
    const keys: string[] = [];
    if (t.kind === 'JOB') {
      const job = await this.prisma.jobOpening.findUnique({ where: { id: t.contentId }, include: { _count: { select: { applications: true } } } });
      if (job?._count.applications) throw new ConflictException({ code: 'JOB_HAS_APPLICATIONS', message: 'Applications are retained, so this opening stays in the trash.' });
      if (job) keys.push(job.descriptionRef);
    } else {
      const row = await this.table(t.kind as ArticleKind).findUnique({ where: { id: t.contentId } });
      if (row) keys.push(row.bodyRef);
      keys.push(...(await this.prisma.contentRevision.findMany({ where: { kind: t.kind, contentId: t.contentId }, select: { bodyRef: true } })).map((r) => r.bodyRef));
    }
    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.contentTrashItem.updateMany({ where: { id, purgedAt: null, restoredAt: null, legalHold: false }, data: { purgedAt: new Date(), purgedBy: actor.userId } });
      if (moved.count !== 1) throw new ConflictException({ code: 'TRASH_ITEM_CLOSED', message: 'This item changed; reload and try again.' });
      if (t.kind === 'JOB') await tx.jobOpening.deleteMany({ where: { id: t.contentId } });
      else {
        const revs = await tx.contentRevision.findMany({ where: { kind: t.kind, contentId: t.contentId }, select: { id: true } });
        await tx.contentMediaRef.deleteMany({ where: { OR: [{ ownerKind: t.kind, ownerId: t.contentId }, { ownerKind: 'REVISION', ownerId: { in: revs.map((r) => r.id) } }] } });
        await tx.contentRevision.deleteMany({ where: { kind: t.kind, contentId: t.contentId } });
        if (t.kind === 'BLOG') await tx.blogPostTag.deleteMany({ where: { postId: t.contentId } });
        const table = ({ BLOG: tx.blogPost, GUIDE: tx.guide, HELP: tx.helpArticle, CASE_STUDY: tx.caseStudy })[t.kind as ArticleKind] as unknown as { deleteMany: (a: object) => Promise<unknown> };
        await table.deleteMany({ where: { id: t.contentId } });
      }
      await this.audit.record({ actorUserId: actor.userId, actorRole: 'admin', action: 'content.purge', targetType: t.kind.toLowerCase(), targetId: t.contentId, beforeState: { title: t.title }, reason: t.purgeReason, requestMeta: meta }, tx);
    });
    for (const k of keys) await this.storage.delete(k).catch(() => undefined);
    return { id, purged: true };
  }
}
