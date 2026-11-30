/** Admin CMS content kinds: API path segment, labels, admin routes and public URL base. */
export type CmsKind = 'blog' | 'guides' | 'help' | 'case-studies';

export const CMS_KINDS: Record<CmsKind, { noun: string; plural: string; admin: string; publicBase: string; categoryType: 'BLOG' | 'GUIDE' | 'HELP' | null }> = {
  blog: { noun: 'Blog Post', plural: 'Blog Posts', admin: '/admin/blog', publicBase: '/blog', categoryType: 'BLOG' },
  guides: { noun: 'Guide', plural: 'Guides', admin: '/admin/resources', publicBase: '/guides', categoryType: 'GUIDE' },
  help: { noun: 'Help Article', plural: 'Help Articles', admin: '/admin/help', publicBase: '/help', categoryType: 'HELP' },
  'case-studies': { noun: 'Case Study', plural: 'Case Studies', admin: '/admin/case-studies', publicBase: '/case-studies', categoryType: null },
};

export type AdminArticle = {
  id: string;
  title: string;
  slug: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  excerpt?: string | null;
  summary?: string | null;
  body?: string;
  seoTitle: string | null;
  metaDescription: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  categoryId?: string | null;
  category?: { id: string; name: string } | null;
  authorId?: string | null;
  author?: { id: string; displayName: string } | null;
  featuredMediaId?: string | null;
  tags?: { tag: { name: string } }[];
  customerName?: string;
  industry?: string | null;
  resultsJson?: { label: string; value: string }[] | null;
  coverMediaId?: string | null;
  /** The open draft revision of a published article (V12 content workflow). */
  revision?: ContentRevision | null;
  inTrash?: boolean;
};

export type RevisionState = 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'SCHEDULED' | 'PUBLISHED' | 'REJECTED' | 'SUPERSEDED';
export type ContentRevision = {
  id: string;
  kind: 'BLOG' | 'GUIDE' | 'HELP' | 'CASE_STUDY';
  contentId: string;
  version: number;
  state: RevisionState;
  title: string;
  body?: string;
  fields: { excerpt?: string | null; seoTitle?: string | null; metaDescription?: string | null; featuredMediaId?: string | null; customerName?: string; industry?: string | null; results?: { label: string; value: string }[] };
  createdBy: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  scheduledFor: string | null;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export const REVISION_TONE = { DRAFT: 'slate', IN_REVIEW: 'amber', APPROVED: 'blue', SCHEDULED: 'blue', PUBLISHED: 'green', REJECTED: 'red', SUPERSEDED: 'slate' } as const;
export const REVISION_LABEL: Record<RevisionState, string> = { DRAFT: 'draft', IN_REVIEW: 'in review', APPROVED: 'approved', SCHEDULED: 'scheduled', PUBLISHED: 'live', REJECTED: 'changes requested', SUPERSEDED: 'earlier version' };
export const KIND_PATH = { BLOG: 'blog', GUIDE: 'guides', HELP: 'help', CASE_STUDY: 'case-studies' } as const;

/** The editor opens on the open draft revision, so edits continue from it; the live version stays untouched. */
export function withDraft(a: AdminArticle): AdminArticle {
  const r = a.revision;
  if (!r) return a;
  const f = r.fields ?? {};
  const cs = a.customerName !== undefined;
  return {
    ...a,
    title: r.title,
    body: r.body ?? a.body,
    seoTitle: f.seoTitle ?? null,
    metaDescription: f.metaDescription ?? null,
    ...(cs
      ? { summary: f.excerpt ?? null, coverMediaId: f.featuredMediaId ?? null, customerName: f.customerName ?? a.customerName, industry: f.industry ?? null, resultsJson: f.results ?? a.resultsJson }
      : { excerpt: f.excerpt ?? null, ...(f.featuredMediaId !== undefined ? { featuredMediaId: f.featuredMediaId } : {}) }),
  };
}
