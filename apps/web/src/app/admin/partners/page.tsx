import Link from 'next/link';
import { Coins, Handshake, Percent, Users } from 'lucide-react';
import { Panel } from '@/components/ui';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, matchesQ } from '@/lib/admin-data';
import { moneyText } from '@/lib/finance';
import { KIND_LABEL, pct, PartnerReport, ReferralProgram } from '@/lib/partners';

export const metadata = { title: 'Partnership Overview' };

const LINKS: [string, string][] = [
  ['/admin/partners/directory?tab=APPLIED', 'Review partner applications'],
  ['/admin/partners/programs', 'Referral commission rules'],
  ['/admin/partners/earnings', 'Partner earnings ledger'],
  ['/admin/partners/payouts', 'Partner payout requests'],
  ['/admin/partners/reports', 'Partner performance reports'],
];

/** Partnership Overview (V12 Partnerships & Affiliates). */
export default async function PartnerOverviewPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q } = await searchParams;
  const [report, programs] = await Promise.all([adminGet<PartnerReport>('/admin/partners/report'), adminGet<ReferralProgram[]>('/admin/partners/programs')]);
  const count = (s: string) => (report?.partners ?? []).filter((p) => p.status === s).reduce((n, p) => n + p.count, 0);
  const earned = (report?.byType ?? []).filter((r) => r.type === 'EARNING').map((r) => ({ currency: r.currency, amountMinor: r.amountMinor }));
  const active = (programs ?? []).filter((p) => p.status === 'ACTIVE' && matchesQ(q, p.name, p.note));
  return (
    <AdminList
      section="Partnerships & Affiliates"
      title="Partnership Overview"
      description="Referral partners and affiliates, their programs, earnings and liabilities."
      basePath="/admin/partners"
      search="Search programs..."
      liveFilters={{ q }}
      metrics={[
        { label: 'Approved partners', icon: <Handshake size={24} />, tone: 'green', value: report ? count('APPROVED') : undefined, note: report ? `${count('APPLIED')} applications waiting` : undefined },
        { label: 'Referred accounts', icon: <Users size={24} />, tone: 'purple', value: report?.referrals },
        { label: 'Earned to date', icon: <Coins size={24} />, tone: 'blue', value: report ? moneyText(earned) : undefined },
        { label: 'Partner liabilities', icon: <Percent size={24} />, tone: 'amber', value: report ? moneyText(report.liabilities) : undefined },
      ]}
      columns={['Program in force', 'Rate', 'Window', 'Payouts']}
      rows={active.map((p) => [
        <span key="n">
          <b>{p.name}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {KIND_LABEL[p.kind]} · v{p.version}
          </small>
        </span>,
        pct(p.rateBps),
        p.durationMonths ? `${p.durationMonths} months` : 'First invoice',
        <StatusPill key="s" tone={p.payoutThresholdMinor != null ? 'green' : 'slate'}>
          {p.payoutThresholdMinor != null ? 'terms approved' : 'closed'}
        </StatusPill>,
      ])}
      empty={{ icon: <Percent size={40} />, title: programs ? 'No partner program in force' : 'Partner data unavailable', text: programs ? 'Partners earn nothing until a referral program is approved.' : 'Your account cannot read partners, or the API is unavailable.' }}
    >
      <Panel title="Partnership workflows">
        <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
          {LINKS.map(([href, label]) => (
            <li key={href}>
              <Link href={href}>{label}</Link>
            </li>
          ))}
        </ul>
      </Panel>
    </AdminList>
  );
}
