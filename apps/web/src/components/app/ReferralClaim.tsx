'use client';

import { useEffect } from 'react';

/** Rendered only while a partner referral code is remembered: claims it once for the signed-in account. */
export function ReferralClaim() {
  useEffect(() => {
    fetch('/api/referral/claim', { method: 'POST' }).catch(() => undefined);
  }, []);
  return null;
}
