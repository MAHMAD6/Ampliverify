'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { toast } from 'sonner';
import { Button, Field, FormGrid, Input, Select, Textarea } from '@/components/ui';
import { ActionMessage } from '@/components/ui/actions';
import { moderateUser } from '@/lib/admin-actions';

const SCOPE_HELP = {
  SYSTEM: 'Whole account. A suspension or ban signs the person out everywhere and blocks every tool.',
  MARKETPLACE: 'Marketplace only: listing, buying, offers, messages and payouts. SEO tools and past purchases stay available.',
} as const;

/**
 * Warn / suspend / ban one customer in the SYSTEM or MARKETPLACE scope.
 * Each submission carries a request ID so a retried click never records the
 * decision twice. Suspensions need an end time (UTC).
 */
export function ModerationForm({ userId, email }: { userId: string; email: string }) {
  const router = useRouter();
  const [scope, setScope] = useState<'SYSTEM' | 'MARKETPLACE'>('MARKETPLACE');
  const [action, setAction] = useState<'WARN' | 'SUSPEND' | 'BAN'>('WARN');
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);
  const [pending, start] = useTransition();
  const requestId = useMemo(() => `mod-${crypto.randomUUID()}`, []);
  const [key, setKey] = useState(requestId);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const until = String(f.get('expiresAt') ?? '');
        const verb = action === 'WARN' ? 'warn' : action === 'SUSPEND' ? 'suspend' : 'ban';
        if (action !== 'WARN' && !window.confirm(`${verb[0].toUpperCase()}${verb.slice(1)} ${email} (${scope === 'SYSTEM' ? 'whole account' : 'marketplace only'})?`)) return;
        setError(null);
        start(async () => {
          const r = await moderateUser(userId, {
            scope,
            action,
            reason: String(f.get('reason') ?? '').trim(),
            severity: String(f.get('severity') ?? 'MEDIUM'),
            caseId: String(f.get('caseId') ?? '').trim() || undefined,
            evidenceRef: String(f.get('evidenceRef') ?? '').trim() || undefined,
            expiresAt: action === 'SUSPEND' && until ? new Date(`${until}Z`).toISOString() : undefined,
            idempotencyKey: key,
          });
          if (!r.ok) {
            setError({ message: r.message, code: r.code });
            toast.error(r.message);
            return;
          }
          toast.success(r.data.sessionsRevoked != null ? `Recorded. ${r.data.sessionsRevoked} session(s) signed out.` : 'Recorded.');
          setKey(`mod-${crypto.randomUUID()}`);
          (e.target as HTMLFormElement).reset();
          router.refresh();
        });
      }}
    >
      <FormGrid>
        <Field label="Scope" hint={SCOPE_HELP[scope]}>
          <Select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
            <option value="MARKETPLACE">Marketplace</option>
            <option value="SYSTEM">System (whole account)</option>
          </Select>
        </Field>
        <Field label="Action">
          <Select value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
            <option value="WARN">Warn</option>
            <option value="SUSPEND">Suspend (until a date)</option>
            <option value="BAN">Ban</option>
          </Select>
        </Field>
        <Field label="Severity">
          <Select name="severity" defaultValue="MEDIUM">
            <option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option>
            <option value="HIGH">High</option>
            <option value="CRITICAL">Critical</option>
          </Select>
        </Field>
        {action === 'SUSPEND' && (
          <Field label="Suspended until (UTC)" hint="Up to 365 days. The suspension ends automatically.">
            <Input name="expiresAt" type="datetime-local" required />
          </Field>
        )}
        <Field label="Internal case ID" hint="Optional, e.g. MOD-2041.">
          <Input name="caseId" maxLength={100} />
        </Field>
        <Field label="Evidence reference" hint="Optional link or ticket reference. Do not paste personal data.">
          <Input name="evidenceRef" maxLength={500} />
        </Field>
      </FormGrid>
      <Field label="Reason (shown to the customer and recorded in the audit log)">
        <Textarea name="reason" required minLength={5} maxLength={2000} rows={3} />
      </Field>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 12 }}>
        <Button type="submit" variant={action === 'WARN' ? 'primary' : 'outline'} loading={pending}>
          {action === 'WARN' ? 'Record warning' : action === 'SUSPEND' ? 'Suspend' : 'Ban'}
        </Button>
        <ActionMessage error={error?.message} code={error?.code} />
      </div>
    </form>
  );
}
