import { RestrictionList } from '@/components/admin/governance/RestrictionList';

export const metadata = { title: 'Suspended / Banned Accounts' };

export default async function RestrictedAccountsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  return <RestrictionList title="Suspended / Banned Accounts" description="Accounts whose access is blocked right now, by scope." basePath="/admin/moderation/restricted" tab={tab} q={q} onlyBlocking />;
}
