export type Person = { id: string; email: string; displayName: string | null } | null;
export type ChatMessage = { id: string; conversationId: string; isStaff: boolean; senderId: string; body: string; createdAt: string };
export type ChatConversation = {
  id: string;
  customerId: string;
  subject: string;
  status: 'OPEN' | 'CLOSED';
  assignedTo: string | null;
  lastAt: string;
  closedAt: string | null;
  createdAt: string;
  messages?: ChatMessage[];
  customer?: Person;
  assignee?: Person;
  _count?: { messages: number };
};
export type Suppression = { id: string; email: string; scope: 'MARKETING' | 'ALL'; reason: string; source: string | null; note: string | null; createdBy: string | null; createdAt: string };
export type ApprovalStatus = 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'RETIRED';
export type MessageTemplate = {
  id: string;
  key: string;
  version: number;
  name: string;
  purpose: 'MARKETING' | 'TRANSACTIONAL';
  subject: string;
  body: string;
  status: ApprovalStatus;
  requestedBy: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
};
export type EmailCampaign = {
  id: string;
  name: string;
  templateId: string;
  audience: string;
  audienceCount: number;
  audienceProof: { subscribed?: number; suppressedAtRequest?: number; filter?: string; countedAt?: string } | null;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'SENDING' | 'SENT' | 'CANCELLED';
  requestedBy: string;
  reviewedBy: string | null;
  decisionNote: string | null;
  sentCount: number;
  suppressedCount: number;
  failedCount: number;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  template: { key: string; version: number; name: string; subject: string };
};
export type Announcement = {
  id: string;
  title: string;
  body: string;
  audience: 'ALL' | 'CUSTOMERS' | 'SELLERS';
  tone: 'INFO' | 'WARNING' | 'MAINTENANCE';
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  startsAt: string;
  endsAt: string | null;
  createdAt: string;
};
export type DeliveryReport = {
  emailConfigured: boolean;
  since: string;
  campaigns: { status: string; count: number }[];
  notifications: { status: string; count: number }[];
  suppressions: { reason: string; count: number }[];
};

export const personName = (p: Person | undefined) => (p ? p.displayName || p.email : '—');

export const CAMPAIGN_TONE: Record<EmailCampaign['status'], 'green' | 'slate' | 'amber' | 'red' | 'blue'> = {
  PENDING_APPROVAL: 'amber',
  APPROVED: 'blue',
  SENDING: 'blue',
  SENT: 'green',
  REJECTED: 'red',
  CANCELLED: 'slate',
};
export const APPROVAL_TONE: Record<ApprovalStatus, 'green' | 'slate' | 'amber' | 'red'> = { PENDING_APPROVAL: 'amber', APPROVED: 'green', REJECTED: 'red', RETIRED: 'slate' };
export const statusLabel = (s: string) => (s === 'PENDING_APPROVAL' ? 'awaiting approval' : s.toLowerCase().replace(/_/g, ' '));
