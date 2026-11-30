import { Ban, Globe2, Wallet } from 'lucide-react';
import { Notice } from '@/components/ui';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, matchesQ } from '@/lib/admin-data';
import { money, MoneyList } from '@/lib/finance';
import { KIND_LABEL, Partner, ReferralProgram } from '@/lib/partners';

export const metadata = { title: 'Commission Payout Requests' };

/**
 * Commission Payout Requests and Approvals (V12 Partnerships & Affiliates).
 * Partner payout terms are still open (V2 decision register), so payouts
 * stay disabled: partners see their recorded balances, and payout requests
 * are refused until a program with a payout minimum is approved and a payout
 * provider is connected. Unsupported countries are refused (AT-042).
 */
export default async function PartnerPayoutsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'requests', q } = await searchParams;
  const [partners, programs] = await Promise.all([adminGet<Partner[]>('/admin/partners?status=APPROVED'), adminGet<ReferralProgram[]>('/admin/partners/programs')]);
  const active = (programs ?? []).filter((p) => p.status === 'ACTIVE');
  const all = (partners ?? []).filter((p) => p.balances.some((b) => BigInt(b.balanceMinor) !== 0n));
  const rows = all.filter((p) => matchesQ(q, p.displayName, p.email, p.country));
  const programFor = (p: Partner) => active.find((a) => a.kind === p.kind);
  return (
    <AdminList
      section="Partnerships & Affiliates"
      title={tab === 'approvals' ? 'Commission Payout Approvals' : 'Commission Payout Requests'}
      description="Partner balances and payout eligibility. Partner payouts are disabled until payout terms are approved."
      about={{ title: 'Why are payouts disabled?', text: 'The partner payout method, minimum and cadence are open business decisions. Earnings keep accruing in the partner ledger and nothing is paid until the terms are approved and a payout provider is connected.' }}
      metrics={[
        { label: 'Partners with a balance', icon: <Wallet size={24} />, tone: 'blue', value: partners ? all.length : undefined },
        { label: 'Payout country unsupported', icon: <Globe2 size={24} />, tone: 'amber', value: partners ? all.filter((p) => !p.payoutCountrySupported).length : undefined },
        { label: 'Programs with payout terms', icon: <Ban size={24} />, tone: 'slate', value: programs ? active.filter((p) => p.payoutThresholdMinor != null).length : undefined },
      ]}
      tabs={[
        { key: 'requests', label: 'Requests' },
        { key: 'approvals', label: 'Approvals' },
      ]}
      activeTab={tab}
      basePath="/admin/partners/payouts"
      search="Search by partner, email or country..."
      liveFilters={{ q }}
      columns={['Partner', 'Balance', 'Available', 'Payout minimum', 'Eligibility']}
      rows={rows.map((p) => {
        const prog = programFor(p);
        return [
          <span key="p">
            <b>{p.displayName}</b>
            <small style={{ display: 'block', color: 'var(--muted)' }}>
              {KIND_LABEL[p.kind]} · {p.email ?? p.userId} · {p.country}
            </small>
          </span>,
          <MoneyList key="b" value={p.balances.map((b) => ({ currency: b.currency, amountMinor: b.balanceMinor }))} />,
          <MoneyList key="a" value={p.balances.map((b) => ({ currency: b.currency, amountMinor: b.availableMinor }))} />,
          <small key="m">{prog?.payoutThresholdMinor != null ? money(prog.payoutThresholdMinor, prog.currency) : 'Not approved'}</small>,
          !p.payoutCountrySupported ? (
            <StatusPill key="e" tone="amber">
              country unsupported
            </StatusPill>
          ) : prog?.payoutThresholdMinor == null ? (
            <StatusPill key="e" tone="slate">
              terms not approved
            </StatusPill>
          ) : (
            <StatusPill key="e" tone="slate">
              provider not connected
            </StatusPill>
          ),
        ];
      })}
      empty={{ icon: <Wallet size={40} />, title: partners ? 'No partner balances' : 'Partner payouts unavailable', text: partners ? 'Balances appear once approved partners earn under an approved program.' : 'Your account cannot read partners, or the API is unavailable.' }}
      footnote="Vendor payouts are managed separately under Marketplace Management → Vendor Payout Management."
    >
      <Notice tone="amber" title="Partner payouts are disabled pending approval">
        No partner payout can be approved or sent until the partner payout terms (method, minimum, cadence, supported countries) are approved in the V2 decision register, a referral program with a payout minimum is activated, and a payout provider is connected. Partner requests are refused with a clear message in the meantime.
      </Notice>
    </AdminList>
  );
}
