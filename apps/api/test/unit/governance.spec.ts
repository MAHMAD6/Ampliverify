import { blocks } from '../../src/governance/moderation.service';
import { hasRecentStepUp, stepUpRequired } from '../../src/common/utils/step-up';

describe('governance policies', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  it('only active suspensions and bans block access; suspensions end at their expiry', () => {
    expect(blocks({ state: 'ACTIVE', action: 'WARN', expiresAt: null }, now)).toBe(false);
    expect(blocks({ state: 'ACTIVE', action: 'BAN', expiresAt: null }, now)).toBe(true);
    expect(blocks({ state: 'LIFTED', action: 'BAN', expiresAt: null }, now)).toBe(false);
    expect(blocks({ state: 'ACTIVE', action: 'SUSPEND', expiresAt: new Date('2026-11-30T12:00:01Z') }, now)).toBe(true);
    expect(blocks({ state: 'ACTIVE', action: 'SUSPEND', expiresAt: new Date('2026-11-30T12:00:00Z') }, now)).toBe(false);
  });

  it('step-up needs two-factor and a sign-in within the window', () => {
    const t = now.getTime();
    expect(hasRecentStepUp({ mfa: false, authTime: t / 1000 }, t)).toBe(false);
    expect(hasRecentStepUp({ mfa: true, authTime: undefined }, t)).toBe(false);
    expect(hasRecentStepUp({ mfa: true, authTime: t / 1000 - 14 * 60 }, t)).toBe(true);
    expect(hasRecentStepUp({ mfa: true, authTime: t / 1000 - 16 * 60 }, t)).toBe(false);
  });

  it('step-up defaults on in production only', () => {
    const env = { ...process.env };
    try {
      delete process.env.ADMIN_STEP_UP;
      process.env.NODE_ENV = 'production';
      expect(stepUpRequired()).toBe(true);
      process.env.NODE_ENV = 'test';
      expect(stepUpRequired()).toBe(false);
      process.env.ADMIN_STEP_UP = 'on';
      expect(stepUpRequired()).toBe(true);
    } finally {
      process.env = env;
    }
  });
});
