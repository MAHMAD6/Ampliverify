import Link from 'next/link';
import { AuthCard } from '@/components/public/AuthCard';
import { ActionButton } from '@/components/ui/actions';
import { apiSend } from '@/lib/api';
import { getSession } from '@/lib/session';

export const metadata = { title: 'Administrator invitation', robots: { index: false, follow: false } };

type Preview = { email: string; role: { key: string; name: string; description: string | null } | null; expiresAt: string; emailMatches: boolean };

/** Accept an administrator invitation: sign in with the invited email, then accept. */
export default async function AdminInvitePage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = '' } = await searchParams;
  const here = `/admin-invite?token=${encodeURIComponent(token)}`;
  const session = await getSession();
  if (!session) {
    return (
      <AuthCard eyebrow="Administrator invitation" title="Sign in to continue" lead="Use the email address the invitation was sent to." cardTitle="Accept invitation" cardText="After signing in you can review and accept the invitation.">
        <div style={{ display: 'grid', gap: 10 }}>
          <Link href={`/login?next=${encodeURIComponent(here)}`} style={{ fontWeight: 700 }}>
            Sign in →
          </Link>
          <Link href={`/signup?next=${encodeURIComponent(here)}`}>Create an account</Link>
        </div>
      </AuthCard>
    );
  }
  const preview = token ? await apiSend<Preview>('POST', '/user/admin-invitations/preview', { token: token.slice(0, 100) }) : null;
  if (!preview?.ok) {
    return (
      <AuthCard eyebrow="Administrator invitation" title="This invitation is not valid" lead={preview && !preview.ok && preview.message ? preview.message : 'It may have expired, been revoked or already been used.'} cardTitle="Need a new invitation?" cardText="Ask the administrator who invited you to send a new one.">
        <Link href="/app/dashboard">Go to AmpliVerify →</Link>
      </AuthCard>
    );
  }
  const p = preview.data;
  return (
    <AuthCard
      eyebrow="Administrator invitation"
      title={`Join the administration team as ${p.role?.name ?? 'administrator'}`}
      lead={p.role?.description ?? 'You will get access to the AmpliVerify administration area.'}
      cardTitle="Accept invitation"
      cardText={p.emailMatches ? `Signed in as ${session.user.email}. Administrators must use two-factor authentication.` : `This invitation is for ${p.email}. You are signed in as ${session.user.email}; sign in with the invited address to accept.`}
    >
      {p.emailMatches ? (
        <ActionButton path="/user/admin-invitations/accept" body={{ token }} redirectTo="/admin">
          Accept invitation
        </ActionButton>
      ) : (
        <Link href={`/login?next=${encodeURIComponent(here)}`} style={{ fontWeight: 700 }}>
          Sign in with another account →
        </Link>
      )}
    </AuthCard>
  );
}
