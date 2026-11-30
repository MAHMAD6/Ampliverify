import { Notice } from '@/components/ui';
import { AccountRestrictions, type MyRestrictions } from '@/components/app/AccountRestrictions';
import { apiGet } from '@/lib/api';

export const metadata = { title: 'Account Restrictions' };

export default async function AccountRestrictionsPage() {
  const r = await apiGet<MyRestrictions>('/user/account/restrictions', { auth: true });
  if (!r.ok) {
    return (
      <Notice tone="amber" title="Restrictions could not be loaded.">
        Try again shortly.
      </Notice>
    );
  }
  return <AccountRestrictions data={r.data} revalidate="/app/settings/restrictions" />;
}
