'use server';

import { revalidatePath } from 'next/cache';
import { apiAction, type ActionResult } from './actions';
import { deleteSessions } from './auth-sessions';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Revokes sign-in sessions for a user. The API authorizes (`user.manage`)
 * and writes the audit record first; only then are the sessions deleted
 * from the auth database.
 */
export async function revokeUserSessions(userId: string, reason: string, sessionId?: string): Promise<ActionResult<{ revoked: number }>> {
  if (!UUID.test(userId)) return { ok: false, message: 'Unknown user.' };
  const r = await apiAction<{ authSubject: string }>('POST', `/admin/users/${userId}/sessions/revoke`, { reason, ...(sessionId ? { sessionId } : {}) });
  if (!r.ok) return r;
  const revoked = await deleteSessions(r.data.authSubject, sessionId);
  revalidatePath('/admin/security');
  return { ok: true, data: { revoked } };
}

/** Suspends or reactivates a user; suspension also signs them out everywhere. */
export async function setUserStatus(userId: string, status: 'ACTIVE' | 'SUSPENDED', reason: string): Promise<ActionResult<{ status: string }>> {
  if (!UUID.test(userId)) return { ok: false, message: 'Unknown user.' };
  const r = await apiAction<{ status: string }>('POST', `/admin/users/${userId}/status`, { status, reason });
  if (!r.ok) return r;
  if (status === 'SUSPENDED') {
    const s = await revokeUserSessions(userId, `Suspended: ${reason}`);
    if (!s.ok) return { ok: false, message: `Suspended, but sessions could not be revoked: ${s.message}` };
  }
  revalidatePath('/admin/users');
  revalidatePath('/admin/security');
  return { ok: true, data: { status: r.data.status } };
}

/** Admin view of one valuation (test runs included), for polling a test calculation. */
export async function getAdminValuation(id: string): Promise<ActionResult<unknown>> {
  if (!UUID.test(id)) return { ok: false, message: 'Unknown valuation.' };
  const { apiGet } = await import('./api');
  const r = await apiGet<unknown>(`/admin/valuation/valuations/${id}`, { auth: true });
  return r.ok ? { ok: true, data: r.data } : { ok: false, message: r.reason === 'forbidden' ? 'You do not have access.' : 'Could not load the valuation.' };
}

export type ModerationRequest = {
  scope: 'SYSTEM' | 'MARKETPLACE';
  action: 'WARN' | 'SUSPEND' | 'BAN';
  reason: string;
  severity: string;
  caseId?: string;
  evidenceRef?: string;
  expiresAt?: string;
  idempotencyKey: string;
};

/**
 * Warn, suspend or ban a customer in one scope (V4 guide §8). The API
 * authorizes, enforces and audits; a SYSTEM suspension or ban then revokes
 * every sign-in session in the auth database.
 */
export async function moderateUser(userId: string, input: ModerationRequest): Promise<ActionResult<{ id: string; sessionsRevoked: number | null }>> {
  if (!UUID.test(userId)) return { ok: false, message: 'Unknown user.' };
  const r = await apiAction<{ restriction: { id: string }; revokeSessionsFor: string | null }>('POST', `/admin/users/${userId}/moderation-actions`, input);
  if (!r.ok) return r;
  let sessionsRevoked: number | null = null;
  if (r.data.revokeSessionsFor) sessionsRevoked = await deleteSessions(r.data.revokeSessionsFor);
  for (const p of ['/admin/moderation', '/admin/users', `/admin/customers/${userId}`]) revalidatePath(p);
  return { ok: true, data: { id: r.data.restriction.id, sessionsRevoked } };
}
