import type { Metadata } from 'next';
import Link from 'next/link';
import { AdminShell } from '@/components/admin/AdminShell';
import { Notice } from '@/components/ui';
import { apiGet } from '@/lib/api';
import type { Me } from '@/lib/types';

export const metadata: Metadata = { title: { default: 'Super Admin', template: '%s · Super Admin' }, robots: { index: false, follow: false } };

/**
 * Every admin read/write is authorized by the API (global permissions). The
 * shell itself carries no data, so it is safe to render before sign-in exists.
 */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const [me, perms] = await Promise.all([apiGet<Me>('/user/me', { auth: true }), apiGet<{ roles: string[]; mfa: boolean; mfaRequired: boolean }>('/admin/me', { auth: true })]);
  // The API refuses the admin console to sessions without two-factor authentication.
  const needsMfa = perms.ok && perms.data.roles.length > 0 && perms.data.mfaRequired && !perms.data.mfa;
  return (
    <AdminShell me={me.ok ? me.data : null}>
      {needsMfa && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone="amber" title="Two-factor authentication required">
            Administrators must use two-factor authentication. Turn it on in <Link href="/app/settings/account">Account Security</Link>, then sign out and sign in again.
          </Notice>
        </div>
      )}
      {children}
    </AdminShell>
  );
}
