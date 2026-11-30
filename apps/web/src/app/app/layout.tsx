import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Wrench } from 'lucide-react';
import { AppShell } from '@/components/app/AppShell';
import { EmptyState, Notice } from '@/components/ui';
import { getAppContext } from '@/lib/project';
import { apiGet } from '@/lib/api';
import { getPlatformInfo } from '@/lib/platform';
import { AccountRestrictions, type MyRestrictions } from '@/components/app/AccountRestrictions';
import { ReferralClaim } from '@/components/app/ReferralClaim';
import { Announcements } from '@/components/app/Announcements';
import type { Announcement } from '@/lib/comms';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function UserAppLayout({ children }: { children: React.ReactNode }) {
  const [{ me, projects, selectedProject }, platform] = await Promise.all([getAppContext(), getPlatformInfo()]);
  // A system suspension or ban blocks every product API; show the decision and the appeal form instead.
  const restrictions = await apiGet<MyRestrictions>('/user/account/restrictions', { auth: true });
  if (restrictions.ok && restrictions.data.systemRestricted) {
    return (
      <AppShell me={me} projects={[]} unread={0}>
        <AccountRestrictions data={restrictions.data} revalidate="/app" />
      </AppShell>
    );
  }
  const [unread, notices] = me
    ? await Promise.all([apiGet<{ count: number }>('/user/notifications/unread-count', { auth: true }), apiGet<Announcement[]>('/user/announcements', { auth: true })])
    : [null, null];
  // In maintenance mode the API refuses product requests except from platform administrators.
  const operator = platform.maintenance.enabled && me ? (await apiGet<{ permissions: string[] }>('/admin/me', { auth: true })).ok : false;
  // A partner referral link remembered before sign-up is claimed once (the API accepts new accounts only).
  const referral = me && (await cookies()).has('av_ref');
  const message = platform.maintenance.message ?? 'AmpliVerify is undergoing scheduled maintenance. Please try again shortly.';
  return (
    <AppShell me={me} projects={projects} selectedId={selectedProject?.id} unread={unread?.ok ? unread.data.count : 0}>
      {referral && <ReferralClaim />}
      {notices?.ok && <Announcements items={notices.data} />}
      {platform.maintenance.enabled && operator && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone="neutral" title="Maintenance mode is on.">
            Customers cannot use the product until it is turned off in Super Admin → Settings.
          </Notice>
        </div>
      )}
      {platform.maintenance.enabled && !operator ? <EmptyState icon={<Wrench size={30} />} title="Scheduled maintenance" description={message} /> : children}
    </AppShell>
  );
}
