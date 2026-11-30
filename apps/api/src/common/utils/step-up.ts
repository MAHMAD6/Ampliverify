import { ForbiddenException } from '@nestjs/common';
import { AuthenticatedActor } from '../types/actor.type';

/**
 * Step-up for high-risk administration (V4 guide §4, V12 STEP_UP list):
 * the administrator must have two-factor authentication on and must have
 * signed in (with that second factor) within ADMIN_STEP_UP_MINUTES
 * (default 15). The sign-in time comes from the signed `auth_time` claim of
 * the session token, never from a client header.
 *
 * ADMIN_STEP_UP=on|off. Default: on in production, off elsewhere (local
 * development and the test suite run without an authenticator app).
 */
export function stepUpRequired() {
  const mode = (process.env.ADMIN_STEP_UP ?? '').toLowerCase();
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  return process.env.NODE_ENV === 'production';
}

export function stepUpMinutes() {
  const n = Number(process.env.ADMIN_STEP_UP_MINUTES ?? 15);
  return Number.isFinite(n) && n >= 1 && n <= 240 ? Math.floor(n) : 15;
}

export function hasRecentStepUp(actor: Pick<AuthenticatedActor, 'mfa' | 'authTime'>, now = Date.now()) {
  if (!actor.mfa || !actor.authTime) return false;
  const age = now - actor.authTime * 1000;
  return age >= -60_000 && age <= stepUpMinutes() * 60_000;
}

export function assertStepUp(actor: AuthenticatedActor) {
  if (!stepUpRequired() || hasRecentStepUp(actor)) return;
  throw new ForbiddenException({
    code: 'STEP_UP_REQUIRED',
    message: actor.mfa
      ? `For your security, sign in again to confirm this action (sign-ins older than ${stepUpMinutes()} minutes need to be confirmed).`
      : 'This action needs two-factor authentication. Turn it on in Account Security, then sign in again.',
  });
}
