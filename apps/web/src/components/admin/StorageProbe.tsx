'use client';

import { useState, useTransition } from 'react';
import { Button } from '@/components/ui';
import { apiAction } from '@/lib/actions';

type Probe = { driver: string; ok: boolean; ms: number; steps: { step: string; ok: boolean; detail?: string }[] };

/** Runs the API's storage probe and lists each step. */
export function StorageProbe() {
  const [result, setResult] = useState<Probe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div>
        <Button
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await apiAction<Probe>('POST', '/admin/ops/storage/test');
              if (r.ok) setResult(r.data);
              else setError(r.message);
            })
          }
        >
          {pending ? 'Testing…' : 'Run Test'}
        </Button>
      </div>
      {error && (
        <p role="alert" style={{ color: 'var(--red, #b91c1c)', fontSize: 14 }}>
          {error}
        </p>
      )}
      {result && (
        <div style={{ fontSize: 14 }}>
          <b style={{ color: result.ok ? 'var(--green, #15803d)' : 'var(--red, #b91c1c)' }}>{result.ok ? 'All checks passed' : 'A check failed'}</b> · {result.ms} ms
          <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
            {result.steps.map((s) => (
              <li key={s.step}>
                {s.ok ? '✓' : '✗'} {s.step}
                {s.detail ? ` — ${s.detail}` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
