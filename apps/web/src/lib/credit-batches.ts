/** Bulk credit batch types shared by the admin pages. */
export type Batch = {
  id: string;
  type: 'CREDIT' | 'PROMOTIONAL_CREDIT';
  amount: string;
  reasonCode: string;
  internalNote: string;
  expiresAt: string | null;
  status: 'PENDING_REVIEW' | 'REJECTED' | 'APPLYING' | 'COMPLETED' | 'PARTIAL';
  total: number;
  applied: number;
  failed: number;
  createdAt: string;
  reviewedAt: string | null;
  completedAt: string | null;
  requester: { id: string; email: string; displayName: string | null } | null;
  reviewer: { id: string; email: string; displayName: string | null } | null;
};

export const BATCH_TONE = { PENDING_REVIEW: 'amber', REJECTED: 'slate', APPLYING: 'blue', COMPLETED: 'green', PARTIAL: 'red' } as const;
export const batchStatus = (s: Batch['status']) => (s === 'PENDING_REVIEW' ? 'Pending review' : s === 'PARTIAL' ? 'Partly applied' : s.charAt(0) + s.slice(1).toLowerCase());
