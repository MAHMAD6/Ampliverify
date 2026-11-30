import { RestrictionList } from '@/components/admin/governance/RestrictionList';

export const metadata = { title: 'Customer Warnings & Restrictions' };

export default async function ModerationPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'active', q } = await searchParams;
  return <RestrictionList title="Customer Warnings & Restrictions" description="Warnings, suspensions and bans for the whole account (system) or the marketplace only." basePath="/admin/moderation" tab={tab} q={q} />;
}
