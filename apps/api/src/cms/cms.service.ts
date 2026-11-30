import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CmsContentType, Prisma, PublishStatus } from '@prisma/client';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { RbacService } from '../rbac/rbac.service';
import { AuditService } from '../audit/audit.service';
import { ContentStorageService } from '../storage/content-storage.service';
import { RequestMeta } from '../common/types/request-meta.type';
import { slugify } from '../common/utils/slug';
import { detectFileType, IMAGE_TYPES, scanWithClamAv, VIDEO_TYPES } from '../storage/file-safety';
import { ContentWorkflowService, REVISION_FIELD_KEYS, RevisionFields } from './content-workflow.service';

export type ArticleKind = 'BLOG' | 'GUIDE' | 'HELP' | 'CASE_STUDY';

export type ArticleInput = {
  title?: string;
  slug?: string;
  excerpt?: string | null;
  body?: string;
  seoTitle?: string | null;
  metaDescription?: string | null;
  categoryId?: string | null;
  authorId?: string | null;
  featuredMediaId?: string | null;
  tags?: string[];
  status?: PublishStatus;
  publishedAt?: string | null;
  customerName?: string;
  industry?: string | null;
  results?: { label: string; value: string }[];
  readingMinutes?: number | null;
  showToc?: boolean;
  showKeyTakeaways?: boolean;
  allowComments?: boolean;
  /** Guides only: hand-picked related guides, in order. */
  relatedIds?: string[];
};

/** Blog posts and guides share author, featured image, tags and display settings. */
const RICH: ArticleKind[] = ['BLOG', 'GUIDE'];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

const delegate = (prisma: PrismaService, kind: ArticleKind) =>
  ({ BLOG: prisma.blogPost, GUIDE: prisma.guide, HELP: prisma.helpArticle, CASE_STUDY: prisma.caseStudy })[kind] as unknown as {
    findMany: (a: object) => Promise<Record<string, unknown>[]>;
    findUnique: (a: object) => Promise<Record<string, unknown> | null>;
    create: (a: object) => Promise<Record<string, unknown>>;
    update: (a: object) => Promise<Record<string, unknown>>;
    delete: (a: object) => Promise<unknown>;
    count: (a: object) => Promise<number>;
    groupBy: (a: object) => Promise<{ status: PublishStatus; _count: number }[]>;
  };

/**
 * Super Admin content management (permission `cms.manage`): blog posts,
 * guides, help articles, case studies, videos, events, categories, tags,
 * authors and the media library. Bodies are markdown in content storage;
 * publishing sets `published_at`, which the public site honours.
 */
@Injectable()
export class CmsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
    private readonly auditLog: AuditService,
    private readonly storage: ContentStorageService,
    private readonly workflow: ContentWorkflowService,
    private readonly config: ConfigService,
  ) {}

  private guard(userId: string) {
    return this.rbac.assertGlobalPermission(userId, 'cms.manage');
  }

  private audit(userId: string, action: string, targetType: string, targetId: string | null, after?: Prisma.InputJsonObject, meta?: RequestMeta) {
    return this.auditLog.record({ actorUserId: userId, actorRole: 'admin', action, targetType, targetId, afterState: after ?? null, requestMeta: meta });
  }

  async overview(userId: string) {
    await this.guard(userId);
    const counts = async (kind: ArticleKind) => {
      const rows = await delegate(this.prisma, kind).groupBy({ by: ['status'], _count: true });
      return { draft: rows.find((r) => r.status === 'DRAFT')?._count ?? 0, published: rows.find((r) => r.status === 'PUBLISHED')?._count ?? 0, archived: rows.find((r) => r.status === 'ARCHIVED')?._count ?? 0 };
    };
    const [blog, guides, help, caseStudies, videos, events, media, jobs, recent] = await Promise.all([
      counts('BLOG'),
      counts('GUIDE'),
      counts('HELP'),
      counts('CASE_STUDY'),
      this.prisma.cmsVideo.count(),
      this.prisma.cmsEvent.count(),
      this.prisma.mediaAsset.count(),
      this.prisma.jobOpening.groupBy({ by: ['status'], _count: true }),
      this.prisma.auditLog.findMany({ where: { eventType: { startsWith: 'content.' } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);
    return { blog, guides, help, caseStudies, videos, events, media, jobs: Object.fromEntries(jobs.map((j) => [j.status, j._count])), recent };
  }

  // ── Articles (blog, guides, help, case studies) ────────────────────────

  async listArticles(userId: string, kind: ArticleKind, filters: { status?: string; q?: string; category?: string } = {}) {
    await this.guard(userId);
    const rows = await delegate(this.prisma, kind).findMany({
      where: {
        ...(filters.status && filters.status in PublishStatus ? { status: filters.status } : {}),
        ...(filters.q ? { title: { contains: filters.q, mode: 'insensitive' } } : {}),
        ...(filters.category && kind !== 'CASE_STUDY' ? { categoryId: filters.category } : {}),
      },
      orderBy: { updatedAt: 'desc' },
      take: 500,
      ...(kind === 'BLOG' ? { include: { author: { select: { id: true, displayName: true } }, category: true, tags: { include: { tag: true } } } } : kind === 'CASE_STUDY' ? {} : { include: { category: true } }),
    });
    const trashed = await this.workflow.trashedIds(kind);
    const open = await this.prisma.contentRevision.findMany({ where: { kind, contentId: { in: rows.map((r) => r.id as string) }, state: { in: ['DRAFT', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'REJECTED'] } }, select: { contentId: true, state: true } });
    const pending = new Map(open.map((o) => [o.contentId, o.state]));
    return rows
      .filter((r) => !trashed.has(r.id as string))
      .map((r) => {
        const { bodyRef: _b, ...rest } = r as Record<string, unknown> & { bodyRef?: string };
        return { ...rest, pendingRevision: pending.get(r.id as string) ?? null };
      });
  }

  async getArticle(userId: string, kind: ArticleKind, id: string) {
    await this.guard(userId);
    const row = await delegate(this.prisma, kind).findUnique({
      where: { id },
      ...(kind === 'BLOG'
        ? { include: { author: true, category: true, tags: { include: { tag: true } }, featuredMedia: true } }
        : kind === 'GUIDE'
          ? { include: { author: true, category: true, tags: { include: { tag: true } }, featuredMedia: true, related: { orderBy: { position: 'asc' }, include: { related: { select: { id: true, title: true, slug: true, status: true } } } } } }
          : kind === 'CASE_STUDY'
            ? {}
            : { include: { category: true } }),
    });
    if (!row) throw new NotFoundException({ code: 'CONTENT_NOT_FOUND', message: 'Content not found.' });
    const { bodyRef, ...rest } = row as Record<string, unknown> & { bodyRef: string };
    const [open, trashed] = await Promise.all([this.workflow.openRevision(kind, id), this.workflow.activeTrash(kind, [id])]);
    const revision = open ? await this.workflow.revisionWithBody(open.id) : null;
    return { ...rest, body: (await this.storage.readText(bodyRef)) ?? '', revision, inTrash: trashed.length > 0 };
  }

  private async uniqueSlug(kind: ArticleKind, wanted: string, exceptId?: string) {
    let slug = slugify(wanted, `item-${Date.now()}`);
    for (let i = 2; i < 50; i++) {
      const existing = await delegate(this.prisma, kind).findUnique({ where: { slug } });
      if (!existing || existing.id === exceptId) return slug;
      slug = `${slugify(wanted, 'item')}-${i}`;
    }
    throw new ConflictException({ code: 'SLUG_TAKEN', message: 'Choose a different URL slug.' });
  }

  private publishFields(input: ArticleInput, current?: { status: PublishStatus; publishedAt: Date | null }) {
    if (input.status === undefined && input.publishedAt === undefined) return {};
    const status = input.status ?? current?.status ?? 'DRAFT';
    const publishedAt = input.publishedAt ? new Date(input.publishedAt) : status === 'PUBLISHED' ? current?.publishedAt ?? new Date() : current?.publishedAt ?? null;
    return { status, publishedAt };
  }

  async createArticle(userId: string, kind: ArticleKind, input: ArticleInput, meta?: RequestMeta) {
    await this.guard(userId);
    if (!input.title?.trim()) throw new BadRequestException({ code: 'TITLE_REQUIRED', message: 'Enter a title.' });
    if (kind === 'CASE_STUDY' && !input.customerName?.trim()) throw new BadRequestException({ code: 'CUSTOMER_REQUIRED', message: 'Enter the customer name.' });
    if (input.status === 'PUBLISHED') await this.assertCanPublish(userId);
    const id = randomUUID();
    const bodyRef = `cms/${kind.toLowerCase()}/${id}.md`;
    await this.storage.writeText(bodyRef, input.body ?? '');
    const slug = await this.uniqueSlug(kind, input.slug || input.title);
    const data: Record<string, unknown> = {
      id,
      title: input.title.trim(),
      slug,
      bodyRef,
      excerpt: kind === 'CASE_STUDY' ? undefined : input.excerpt ?? null,
      seoTitle: input.seoTitle ?? null,
      metaDescription: input.metaDescription ?? null,
      ...this.publishFields(input),
    };
    if (kind !== 'CASE_STUDY') data.categoryId = input.categoryId ?? null;
    if (RICH.includes(kind)) {
      data.authorId = input.authorId ?? null;
      data.featuredMediaId = input.featuredMediaId ?? null;
      Object.assign(data, this.displaySettings(input));
    }
    if (kind === 'CASE_STUDY') {
      Object.assign(data, { customerName: input.customerName!.trim(), industry: input.industry ?? null, summary: input.excerpt ?? null, coverMediaId: input.featuredMediaId ?? null, resultsJson: input.results ?? Prisma.DbNull });
      delete data.excerpt;
    }
    const row = await delegate(this.prisma, kind).create({ data });
    if (RICH.includes(kind) && input.tags) await this.setTags(kind, id, input.tags);
    if (kind === 'GUIDE' && input.relatedIds) await this.setRelated(id, input.relatedIds);
    await this.audit(userId, `content.${kind.toLowerCase()}.create`, kind.toLowerCase(), id, { title: data.title as string, status: String(row.status) }, meta);
    if (row.status === 'PUBLISHED') await this.workflow.snapshotPublished(kind, id, userId);
    else await this.workflow.setMediaRefs(kind, id, input.body ?? '');
    return this.getArticle(userId, kind, id);
  }

  async updateArticle(userId: string, kind: ArticleKind, id: string, input: ArticleInput, meta?: RequestMeta) {
    await this.guard(userId);
    const current = (await delegate(this.prisma, kind).findUnique({ where: { id } })) as (Record<string, unknown> & { bodyRef: string; status: PublishStatus; publishedAt: Date | null; title: string }) | null;
    if (!current) throw new NotFoundException({ code: 'CONTENT_NOT_FOUND', message: 'Content not found.' });
    const nextStatus = input.status ?? current.status;
    if (nextStatus === 'PUBLISHED' && current.status !== 'PUBLISHED') await this.assertCanPublish(userId);
    if (current.status === 'PUBLISHED' && nextStatus === 'PUBLISHED') {
      // Live content is never edited in place (AT-052): changes become the open draft revision.
      const changed = await this.revisableChanges(kind, current, input);
      if (changed) await this.workflow.saveDraft(userId, kind, id, changed, meta);
      input = { ...input };
      for (const k of ['title', 'body', ...REVISION_FIELD_KEYS] as const) delete (input as Record<string, unknown>)[k];
    }
    if (input.body !== undefined) {
      await this.storage.writeText(current.bodyRef, input.body);
      await this.workflow.setMediaRefs(kind, id, input.body);
    }
    const data: Record<string, unknown> = {
      ...(input.title !== undefined && { title: input.title.trim() }),
      ...(input.slug !== undefined && { slug: await this.uniqueSlug(kind, input.slug, id) }),
      ...(input.seoTitle !== undefined && { seoTitle: input.seoTitle }),
      ...(input.metaDescription !== undefined && { metaDescription: input.metaDescription }),
      ...this.publishFields(input, current),
    };
    if (kind === 'CASE_STUDY') {
      Object.assign(data, {
        ...(input.excerpt !== undefined && { summary: input.excerpt }),
        ...(input.customerName !== undefined && { customerName: input.customerName }),
        ...(input.industry !== undefined && { industry: input.industry }),
        ...(input.results !== undefined && { resultsJson: input.results }),
        ...(input.featuredMediaId !== undefined && { coverMediaId: input.featuredMediaId }),
      });
    } else {
      Object.assign(data, { ...(input.excerpt !== undefined && { excerpt: input.excerpt }), ...(input.categoryId !== undefined && { categoryId: input.categoryId }) });
    }
    if (RICH.includes(kind)) {
      Object.assign(data, { ...(input.authorId !== undefined && { authorId: input.authorId }), ...(input.featuredMediaId !== undefined && { featuredMediaId: input.featuredMediaId }), ...this.displaySettings(input) });
    }
    // Touch updatedAt even when only the body changed.
    data.updatedAt = new Date();
    await delegate(this.prisma, kind).update({ where: { id }, data });
    if (RICH.includes(kind) && input.tags) await this.setTags(kind, id, input.tags);
    if (kind === 'GUIDE' && input.relatedIds) await this.setRelated(id, input.relatedIds);
    const action = input.status === 'PUBLISHED' && current.status !== 'PUBLISHED' ? 'publish' : input.status === 'ARCHIVED' ? 'archive' : 'update';
    await this.audit(userId, `content.${kind.toLowerCase()}.${action}`, kind.toLowerCase(), id, { title: (data.title as string) ?? current.title, status: (data.status as string) ?? current.status }, meta);
    if (action === 'publish') await this.workflow.snapshotPublished(kind, id, userId);
    else if (current.status === 'PUBLISHED' && nextStatus !== 'PUBLISHED') {
      const row = (await delegate(this.prisma, kind).findUnique({ where: { id } })) as { slug: string } | null;
      if (row) await this.workflow.invalidate(kind, row.slug);
    }
    return this.getArticle(userId, kind, id);
  }

  private async assertCanPublish(userId: string) {
    if (!(await this.workflow.canPublish(userId))) throw new ForbiddenException({ code: 'PUBLISH_PERMISSION_REQUIRED', message: 'Submit this for review; a content publisher makes it live.' });
  }

  /** The revisable fields of an update that differ from the open revision (or, without one, the live version). */
  private async revisableChanges(kind: ArticleKind, current: Record<string, unknown> & { bodyRef: string; title: string }, input: ArticleInput) {
    const open = await this.workflow.openRevision(kind, current.id as string);
    const base: RevisionFields & { title: string; body: string } = open
      ? { ...(open.fields as RevisionFields), title: open.title, body: (await this.storage.readText(open.bodyRef)) ?? '' }
      : { ...this.workflow.liveFields(kind, current as never), title: current.title, body: (await this.storage.readText(current.bodyRef)) ?? '' };
    const out: Partial<RevisionFields & { title: string; body: string }> = {};
    const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
    if (input.title !== undefined && input.title.trim() !== base.title) out.title = input.title.trim();
    if (input.body !== undefined && input.body !== base.body) out.body = input.body;
    for (const k of REVISION_FIELD_KEYS) {
      const v = (input as Record<string, unknown>)[k];
      if (v !== undefined && !same(v, (base as Record<string, unknown>)[k])) (out as Record<string, unknown>)[k] = v;
    }
    return Object.keys(out).length ? out : null;
  }

  async deleteArticle(userId: string, kind: ArticleKind, id: string, meta?: RequestMeta) {
    await this.guard(userId);
    const current = (await delegate(this.prisma, kind).findUnique({ where: { id } })) as { bodyRef: string; status: PublishStatus; title: string } | null;
    if (!current) throw new NotFoundException({ code: 'CONTENT_NOT_FOUND', message: 'Content not found.' });
    if (current.status === 'PUBLISHED') throw new ConflictException({ code: 'CONTENT_PUBLISHED', message: 'Unpublish or archive the item before deleting it.' });
    // Moves to Trash & Recovery; permanent purge is a separate, two-person step.
    await this.workflow.moveToTrash(userId, kind, id, current.title, current.status, undefined, meta);
    await delegate(this.prisma, kind).update({ where: { id }, data: { status: 'ARCHIVED' } });
    return { id, deleted: true, trashed: true };
  }

  private displaySettings(input: ArticleInput) {
    if (input.readingMinutes !== undefined && input.readingMinutes !== null && !(Number.isInteger(input.readingMinutes) && input.readingMinutes >= 1 && input.readingMinutes <= 600)) {
      throw new BadRequestException({ code: 'INVALID_READING_TIME', message: 'Reading time must be between 1 and 600 minutes.' });
    }
    return {
      ...(input.readingMinutes !== undefined && { readingMinutes: input.readingMinutes }),
      ...(input.showToc !== undefined && { showToc: input.showToc }),
      ...(input.showKeyTakeaways !== undefined && { showKeyTakeaways: input.showKeyTakeaways }),
      ...(input.allowComments !== undefined && { allowComments: input.allowComments }),
    };
  }

  private async setTags(kind: ArticleKind, id: string, names: string[]) {
    const tags = [];
    for (const name of [...new Set(names.map((n) => n.trim()).filter(Boolean))].slice(0, 20)) {
      const slug = slugify(name, 'tag');
      tags.push(await this.prisma.cmsTag.upsert({ where: { slug }, create: { name, slug }, update: {} }));
    }
    if (kind === 'GUIDE') {
      await this.prisma.$transaction([this.prisma.guideTag.deleteMany({ where: { guideId: id } }), this.prisma.guideTag.createMany({ data: tags.map((t) => ({ guideId: id, tagId: t.id })) })]);
      return;
    }
    await this.prisma.$transaction([
      this.prisma.blogPostTag.deleteMany({ where: { postId: id } }),
      this.prisma.blogPostTag.createMany({ data: tags.map((t) => ({ postId: id, tagId: t.id })) }),
    ]);
  }

  /** Hand-picked related guides (max 6, never itself). */
  private async setRelated(guideId: string, ids: string[]) {
    const wanted = [...new Set(ids)].filter((x) => x !== guideId).slice(0, 6);
    const found = await this.prisma.guide.findMany({ where: { id: { in: wanted } }, select: { id: true } });
    if (found.length !== wanted.length) throw new BadRequestException({ code: 'RELATED_NOT_FOUND', message: 'A related guide no longer exists.' });
    await this.prisma.$transaction([
      this.prisma.guideRelated.deleteMany({ where: { guideId } }),
      this.prisma.guideRelated.createMany({ data: wanted.map((relatedId, position) => ({ guideId, relatedId, position })) }),
    ]);
  }

  // ── Taxonomy ───────────────────────────────────────────────────────────

  async categories(userId: string, type?: CmsContentType) {
    await this.guard(userId);
    return this.prisma.cmsCategory.findMany({
      where: type ? { contentType: type } : {},
      orderBy: [{ contentType: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { blogPosts: true, guides: true, helpArticles: true } } },
    });
  }

  async createCategory(userId: string, input: { contentType: CmsContentType; name: string; slug?: string }, meta?: RequestMeta) {
    await this.guard(userId);
    const slug = slugify(input.slug || input.name, 'category');
    try {
      const c = await this.prisma.cmsCategory.create({ data: { contentType: input.contentType, name: input.name.trim(), slug } });
      await this.audit(userId, 'content.category.create', 'cms_category', c.id, { name: c.name, contentType: c.contentType }, meta);
      return c;
    } catch {
      throw new ConflictException({ code: 'CATEGORY_EXISTS', message: 'A category with this slug already exists.' });
    }
  }

  async updateCategory(userId: string, id: string, input: { name?: string; slug?: string }) {
    await this.guard(userId);
    return this.prisma.cmsCategory.update({ where: { id }, data: { ...(input.name && { name: input.name.trim() }), ...(input.slug && { slug: slugify(input.slug, 'category') }) } });
  }

  async deleteCategory(userId: string, id: string, meta?: RequestMeta) {
    await this.guard(userId);
    await this.prisma.cmsCategory.delete({ where: { id } });
    await this.audit(userId, 'content.category.delete', 'cms_category', id, undefined, meta);
    return { id, deleted: true };
  }

  async tags(userId: string) {
    await this.guard(userId);
    return this.prisma.cmsTag.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { posts: true } } } });
  }

  async authors(userId: string) {
    await this.guard(userId);
    return this.prisma.cmsAuthor.findMany({ orderBy: { displayName: 'asc' }, include: { _count: { select: { blogPosts: true } }, user: { select: { id: true, email: true } } } });
  }

  async upsertAuthor(userId: string, id: string | null, input: { displayName: string; slug?: string; bio?: string | null; userId?: string | null; avatarMediaId?: string | null }, meta?: RequestMeta) {
    await this.guard(userId);
    const data = { displayName: input.displayName.trim(), slug: slugify(input.slug || input.displayName, 'author'), bio: input.bio ?? null, userId: input.userId ?? null, ...(input.avatarMediaId !== undefined && { avatarMediaId: input.avatarMediaId }) };
    try {
      const a = id ? await this.prisma.cmsAuthor.update({ where: { id }, data }) : await this.prisma.cmsAuthor.create({ data });
      await this.audit(userId, id ? 'content.author.update' : 'content.author.create', 'cms_author', a.id, { displayName: a.displayName }, meta);
      return a;
    } catch {
      throw new ConflictException({ code: 'AUTHOR_EXISTS', message: 'An author with this slug or user already exists.' });
    }
  }

  async deleteAuthor(userId: string, id: string) {
    await this.guard(userId);
    await this.prisma.cmsAuthor.delete({ where: { id } });
    return { id, deleted: true };
  }

  // ── Media ──────────────────────────────────────────────────────────────

  async media(userId: string, q?: string) {
    await this.guard(userId);
    const rows = await this.prisma.mediaAsset.findMany({
      where: q ? { OR: [{ altText: { contains: q, mode: 'insensitive' } }, { storageKey: { contains: q, mode: 'insensitive' } }] } : {},
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: { uploader: { select: { displayName: true, email: true } }, _count: { select: { blogPosts: true, guides: true, authorAvatars: true } } },
    });
    const refs = await this.prisma.contentMediaRef.groupBy({ by: ['mediaId'], where: { mediaId: { in: rows.map((r) => r.id) } }, _count: true });
    const refCount = new Map(refs.map((r) => [r.mediaId, r._count]));
    return rows.map((m) => ({ ...m, bodyRefs: refCount.get(m.id) ?? 0, kind: m.mimeType.startsWith('video/') ? 'video' : 'image', url: `/api/v1/public/media/${m.id}` }));
  }

  async upload(userId: string, file: { buffer: Buffer; originalname: string; size: number } | undefined, altText: string | undefined, meta?: RequestMeta) {
    await this.guard(userId);
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Choose an image or video to upload.' });
    const type = detectFileType(file.buffer, [...IMAGE_TYPES, ...VIDEO_TYPES]);
    if (!type) throw new BadRequestException({ code: 'UNSUPPORTED_FILE', message: 'Upload a PNG, JPEG, GIF or WebP image, or an MP4, WebM or MOV video.' });
    const video = type.mime.startsWith('video/');
    if (file.size > (video ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES)) {
      throw new BadRequestException({ code: 'FILE_TOO_LARGE', message: video ? 'Videos must be 50 MB or smaller.' : 'Images must be 10 MB or smaller.' });
    }
    // Malware check before anything is stored (AT-056); files that fail are never kept.
    const scan = await scanWithClamAv(file.buffer, this.config.get<string>('CLAMAV_HOST'), Number(this.config.get('CLAMAV_PORT') ?? 3310));
    if (scan === 'INFECTED') {
      await this.audit(userId, 'content.media.rejected', 'media_asset', null, { mimeType: type.mime, reason: 'MALWARE_DETECTED' }, meta);
      throw new BadRequestException({ code: 'MALWARE_DETECTED', message: 'The file was rejected by the malware scan.' });
    }
    if (scan === 'FAILED') throw new ServiceUnavailableException({ code: 'SCAN_FAILED', message: 'The malware scan could not be completed. Try again shortly.' });
    if (scan === null && this.config.get<string>('CMS_MEDIA_SCAN') === 'required') throw new ServiceUnavailableException({ code: 'SCANNER_UNAVAILABLE', message: 'Malware scanning is required but not configured.' });
    const id = randomUUID();
    const storageKey = `media/${id}.${type.ext}`;
    await this.storage.writeBuffer(storageKey, file.buffer, type.mime);
    const asset = await this.prisma.mediaAsset.create({ data: { id, storageKey, mimeType: type.mime, sizeBytes: BigInt(file.size), altText: altText?.trim() || null, scanResult: scan ?? 'NOT_SCANNED', uploadedBy: userId } });
    await this.audit(userId, 'content.media.upload', 'media_asset', id, { mimeType: type.mime, size: file.size, scan: scan ?? 'NOT_SCANNED' }, meta);
    return { ...asset, url: `/api/v1/public/media/${id}` };
  }

  async updateMedia(userId: string, id: string, altText: string | null) {
    await this.guard(userId);
    return this.prisma.mediaAsset.update({ where: { id }, data: { altText } });
  }

  async deleteMedia(userId: string, id: string, meta?: RequestMeta) {
    await this.guard(userId);
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id }, include: { _count: { select: { blogPosts: true, guides: true, authorAvatars: true } } } });
    if (!asset) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'File not found.' });
    if (asset._count.blogPosts || asset._count.guides || asset._count.authorAvatars) {
      throw new ConflictException({ code: 'MEDIA_IN_USE', message: 'This file is used as a featured image or author photo.' });
    }
    // Shared assets: bodies (live and draft revisions) and case-study covers are checked before deletion (AT-057).
    const [refs, covers] = await Promise.all([this.prisma.contentMediaRef.count({ where: { mediaId: id } }), this.prisma.caseStudy.count({ where: { coverMediaId: id } })]);
    if (refs || covers) throw new ConflictException({ code: 'MEDIA_IN_USE', message: `This file is used in ${refs + covers} article(s) or drafts. Remove it from them first.` });
    await this.prisma.mediaAsset.delete({ where: { id } });
    await this.storage.delete(asset.storageKey).catch(() => undefined);
    await this.audit(userId, 'content.media.delete', 'media_asset', id, undefined, meta);
    return { id, deleted: true };
  }

  /** Public delivery of library images (used on published pages). */
  async mediaFile(id: string) {
    const asset = await this.prisma.mediaAsset.findUnique({ where: { id } });
    if (!asset) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'File not found.' });
    const body = await this.storage.readBuffer(asset.storageKey);
    if (!body) throw new NotFoundException({ code: 'MEDIA_NOT_FOUND', message: 'File not found.' });
    return { body, mimeType: asset.mimeType };
  }

  // ── Videos & events ────────────────────────────────────────────────────

  async videos(userId: string) {
    await this.guard(userId);
    return this.prisma.cmsVideo.findMany({ orderBy: { updatedAt: 'desc' } });
  }

  async saveVideo(userId: string, id: string | null, input: { title: string; slug?: string; description?: string | null; videoUrl: string; thumbnailId?: string | null; durationSec?: number | null; status?: PublishStatus }, meta?: RequestMeta) {
    await this.guard(userId);
    const url = new URL(input.videoUrl);
    if (url.protocol !== 'https:') throw new BadRequestException({ code: 'INVALID_URL', message: 'Use an https video URL.' });
    const current = id ? await this.prisma.cmsVideo.findUnique({ where: { id } }) : null;
    const data = {
      title: input.title.trim(),
      slug: slugify(input.slug || input.title, 'video'),
      description: input.description ?? null,
      videoUrl: url.toString(),
      thumbnailId: input.thumbnailId ?? null,
      durationSec: input.durationSec ?? null,
      ...(input.status && { status: input.status, publishedAt: input.status === 'PUBLISHED' ? current?.publishedAt ?? new Date() : current?.publishedAt ?? null }),
    };
    try {
      const v = id ? await this.prisma.cmsVideo.update({ where: { id }, data }) : await this.prisma.cmsVideo.create({ data });
      await this.audit(userId, id ? 'content.video.update' : 'content.video.create', 'cms_video', v.id, { title: v.title, status: v.status }, meta);
      return v;
    } catch {
      throw new ConflictException({ code: 'SLUG_TAKEN', message: 'Choose a different URL slug.' });
    }
  }

  async deleteVideo(userId: string, id: string) {
    await this.guard(userId);
    await this.prisma.cmsVideo.delete({ where: { id } });
    return { id, deleted: true };
  }

  async events(userId: string) {
    await this.guard(userId);
    return this.prisma.cmsEvent.findMany({ orderBy: { startsAt: 'desc' } });
  }

  async saveEvent(
    userId: string,
    id: string | null,
    input: { title: string; slug?: string; summary?: string | null; eventType?: string; startsAt: string; endsAt?: string | null; timezone?: string; locationText?: string | null; registrationUrl?: string | null; status?: PublishStatus },
    meta?: RequestMeta,
  ) {
    await this.guard(userId);
    if (input.registrationUrl && new URL(input.registrationUrl).protocol !== 'https:') throw new BadRequestException({ code: 'INVALID_URL', message: 'Use an https registration URL.' });
    const current = id ? await this.prisma.cmsEvent.findUnique({ where: { id } }) : null;
    const data = {
      title: input.title.trim(),
      slug: slugify(input.slug || input.title, 'event'),
      summary: input.summary ?? null,
      eventType: input.eventType ?? 'WEBINAR',
      startsAt: new Date(input.startsAt),
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
      timezone: input.timezone ?? 'UTC',
      locationText: input.locationText ?? null,
      registrationUrl: input.registrationUrl ?? null,
      ...(input.status && { status: input.status, publishedAt: input.status === 'PUBLISHED' ? current?.publishedAt ?? new Date() : current?.publishedAt ?? null }),
    };
    try {
      const e = id ? await this.prisma.cmsEvent.update({ where: { id }, data }) : await this.prisma.cmsEvent.create({ data });
      await this.audit(userId, id ? 'content.event.update' : 'content.event.create', 'cms_event', e.id, { title: e.title, status: e.status }, meta);
      return e;
    } catch {
      throw new ConflictException({ code: 'SLUG_TAKEN', message: 'Choose a different URL slug.' });
    }
  }

  async deleteEvent(userId: string, id: string) {
    await this.guard(userId);
    await this.prisma.cmsEvent.delete({ where: { id } });
    return { id, deleted: true };
  }
}
