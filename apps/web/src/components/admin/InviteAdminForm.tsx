'use client';

import { useState, useTransition } from 'react';
import { Button, Field, Input, Select, Textarea } from '@/components/ui';
import { apiAction } from '@/lib/actions';

type Created = { id: string; email: string; role: { key: string; name: string }; expiresAt: string; emailed: boolean; link: string };

/**
 * Invite an administrator. The API returns the one-time link once; it is
 * shown here so it can be shared another way when email is not configured.
 */
export function InviteAdminForm({ roles }: { roles: { id: string; name: string }[] }) {
  const [created, setCreated] = useState<Created | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      style={{ display: 'grid', gap: 12 }}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const form = e.currentTarget;
        start(async () => {
          setError(null);
          setCreated(null);
          const r = await apiAction<Created>('POST', '/admin/admin-invitations', { email: String(f.get('email') ?? ''), roleId: String(f.get('roleId') ?? ''), note: String(f.get('note') ?? '') }, ['/admin/admins/invitations']);
          if (r.ok) {
            setCreated(r.data);
            form.reset();
          } else setError(r.message);
        });
      }}
    >
      <Field label="Email address" htmlFor="inv-email">
        <Input id="inv-email" name="email" type="email" required maxLength={254} autoComplete="off" />
      </Field>
      <Field label="Role" htmlFor="inv-role" hint="Super Admin is never granted by invitation.">
        <Select id="inv-role" name="roleId" required defaultValue="">
          <option value="" disabled>
            Choose a role
          </option>
          {roles.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Reason" htmlFor="inv-note">
        <Textarea id="inv-note" name="note" required minLength={3} maxLength={500} rows={2} />
      </Field>
      <div>
        <Button type="submit" loading={pending}>
          Send invitation
        </Button>
      </div>
      {error && (
        <p role="alert" style={{ color: 'var(--red, #b91c1c)', fontSize: 14 }}>
          {error}
        </p>
      )}
      {created && (
        <div role="status" style={{ fontSize: 14, display: 'grid', gap: 6 }}>
          <b>
            Invitation created for {created.email} ({created.role.name}).
          </b>
          <span>{created.emailed ? 'An email with the link was sent.' : 'Email is not configured, so share this link with the invitee directly. It is shown only once.'}</span>
          <Input readOnly value={created.link} onFocus={(e) => e.currentTarget.select()} aria-label="Invitation link" />
        </div>
      )}
    </form>
  );
}
