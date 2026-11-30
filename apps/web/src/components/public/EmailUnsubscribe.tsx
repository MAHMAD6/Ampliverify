'use client';

import { useState, useTransition } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { emailUnsubscribe } from '@/lib/public-actions';
import s from './site.module.css';

/** Marketing email unsubscribe. Runs on a button press so link scanners cannot trigger it. */
export function EmailUnsubscribe({ e, sig }: { e: string; sig: string }) {
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  if (done) {
    return (
      <div className={s.card} style={{ textAlign: 'center', display: 'grid', gap: 12, justifyItems: 'center' }}>
        <CheckCircle2 size={36} color="#15803d" />
        <h2 className={s.cardTitle}>You’ve been unsubscribed</h2>
        <p className={s.cardText}>You won’t receive marketing email from AmpliVerify at this address. Account and security messages still arrive.</p>
      </div>
    );
  }
  return (
    <div className={s.card} style={{ textAlign: 'center', display: 'grid', gap: 14, justifyItems: 'center' }}>
      <h2 className={s.cardTitle}>Unsubscribe from marketing email</h2>
      <p className={s.cardText}>Press the button to stop receiving newsletters and promotional email.</p>
      <button
        type="button"
        className={s.btn}
        disabled={pending || !e || !sig}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await emailUnsubscribe(e, sig);
            if (r.ok) setDone(true);
            else setError(r.message);
          })
        }
      >
        {pending ? 'Working…' : 'Unsubscribe'}
      </button>
      {(error || !e || !sig) && (
        <p className={s.formError} role="alert">
          {error ?? 'This link is incomplete. Open the link from your email again.'}
        </p>
      )}
    </div>
  );
}
