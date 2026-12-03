/** Shapes returned by apps/api. Keep in sync with the API services. */

export type Category = { name: string; slug: string } | null;

export type ContentAuthor = { displayName: string; slug: string; bio?: string | null; avatarUrl?: string | null };

export type ContentSummary = {
  slug: string;
  /** Image from the Media Library (served at /media/:id). */
  featuredMediaId?: string | null;
  imageUrl?: string | null;
  title: string;
  excerpt: string | null;
  publishedAt: string;
  updatedAt?: string;
  category: Category;
  author?: ContentAuthor | null;
  readingMinutes?: number;
};

export type ContentDetail = ContentSummary & {
  seoTitle: string | null;
  metaDescription: string | null;
  body: string | null;
  tags?: { name: string; slug: string }[];
  showToc?: boolean;
  showKeyTakeaways?: boolean;
  allowComments?: boolean;
  related?: ContentSummary[];
};

export type JobSummary = {
  slug: string;
  title: string;
  department: string | null;
  locationText: string | null;
  employmentType: string;
  workArrangement: 'REMOTE' | 'HYBRID' | 'ON_SITE' | null;
  compensationText: string | null;
  summary: string | null;
  applicationDeadline: string | null;
  requireResume: boolean;
  requireCoverLetter: boolean;
  publishedAt: string;
};

export type JobDetail = JobSummary & {
  seoTitle: string | null;
  metaDescription: string | null;
  description: string | null;
};

export type PublicPlan = {
  code: string;
  name: string;
  description: string | null;
  isFeatured?: boolean;
  prices: { billingInterval: 'MONTHLY' | 'ANNUAL'; currency: string; amountMinor: string }[];
  entitlements: {
    enabled: boolean;
    limitNumeric: string | null;
    feature: { key: string; name: string; valueType: 'BOOLEAN' | 'LIMIT' | 'CONFIG'; moduleKey: string | null };
  }[];
};

export type IntegrationProvider = { key: string; name: string; authType: string };

export type Me = {
  id: string;
  email: string;
  displayName: string | null;
  status: string;
  createdAt: string;
  seller?: { status: 'ONBOARDING' | 'ACTIVE' | 'SUSPENDED' } | null;
  /** Whether this session signed in with two-factor authentication. */
  mfa?: boolean;
};

export type Project = {
  id: string;
  organizationId: string;
  workspaceId: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'PAUSED' | 'ARCHIVED';
  createdAt: string;
  updatedAt: string;
  /** Present on list responses: first domain added to the project. */
  primaryDomain?: string | null;
  primaryGoal?: 'SEO' | 'CONTENT' | 'GEO' | 'ALL' | null;
};
