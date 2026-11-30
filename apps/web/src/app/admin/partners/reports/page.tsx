import { BarChart3 } from 'lucide-react';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, matchesQ } from '@/lib/admin-data';
import { money } from '@/lib/finance';
import { KIND_LABEL, Partner, PARTNER_STATUS_TONE } from '@/lib/partners';

export const metadata = { title: 'Partner Performance Reports' };

/** Partner Performance Reports (V12 Partnerships & Affiliates): referrals and earnings per partner, per currency. */
export default async function PartnerReportsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const data = await adminGet<Partner[]>('/admin/partners');
  const rows = (data ?? []).filter((p) => p.status !== 'APPLIED' && p.status !== 'REJECTED' && matchesQ(q, p.displayName, p.email)).sort((a, b) => b.referrals - a.referrals);
  return (
    <AdminList
      section="Partnerships & Affiliates"
      title="Partner Performance Reports"
      description="Referred accounts, earnings and balances per partner. Amounts are shown per currency and never added across currencies."
      basePath="/admin/partners/reports"
      search="Search by partner or email..."
      liveFilters={{ q }}
      columns={['Partner', 'Type', 'Status', 'Referred accounts', 'Earned', 'Balance']}
      rows={rows.map((p) => [
        <span key="p">
          <b>{p.displayName}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>{p.email ?? p.userId}</small>
        </span>,
        KIND_LABEL[p.kind],
        <StatusPill key="s" tone={PARTNER_STATUS_TONE[p.status]}>
          {p.status.toLowerCase()}
        </StatusPill>,
        p.referrals,
        p.balances.map((b) => money(b.earnedMinor, b.currency)).join(' · ') || '—',
        p.balances.map((b) => money(b.balanceMinor, b.currency)).join(' · ') || '—',
      ])}
      empty={{ icon: <BarChart3 size={40} />, title: data ? 'No partner activity yet' : 'Partner reports unavailable', text: data ? 'Approved partners appear here with their referrals and earnings.' : 'Your account cannot read partners, or the API is unavailable.' }}
    />
  );
}
