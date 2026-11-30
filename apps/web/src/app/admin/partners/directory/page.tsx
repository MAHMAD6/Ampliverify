import { FileSignature, Handshake, UserCheck, Users } from 'lucide-react';
import { Input, Select } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { MoneyList } from '@/lib/finance';
import { KIND_LABEL, Partner, PARTNER_STATUS_TONE } from '@/lib/partners';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Partner & Affiliate Directory' };

const TITLES: Record<string, string> = { all: 'Partner & Affiliate Directory', APPLIED: 'Partner Applications', agreements: 'Partner Agreements', APPROVED: 'Partner & Affiliate Directory', SUSPENDED: 'Partner & Affiliate Directory', REJECTED: 'Partner & Affiliate Directory' };

/**
 * Partner & Affiliate Directory, Applications and Agreements (V12
 * Partnerships & Affiliates). A partner becomes active only when an
 * administrator records the signed agreement and its version; partners
 * cannot decide their own accounts.
 */
export default async function PartnerDirectoryPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const [data, { me }] = await Promise.all([adminGet<Partner[]>('/admin/partners'), getAppContext()]);
  const all = data ?? [];
  const inTab = (p: Partner) => (tab === 'all' ? true : tab === 'agreements' ? !!p.agreementRef : p.status === tab);
  const rows = all.filter((p) => inTab(p) && matchesQ(q, p.displayName, p.email, p.code, p.country, p.agreementRef));
  return (
    <AdminList
      section="Partnerships & Affiliates"
      title={TITLES[tab] ?? TITLES.all}
      description="Subscription referral partners and marketplace affiliates: applications, signed agreements, referral codes and earnings."
      about={{ title: 'When does a partner earn?', text: 'Only after approval with a signed agreement, and only under an approved referral program. Referral partners earn on paid subscription invoices, excluding tax. Marketplace affiliate awards wait for the affiliate-funding decision.' }}
      metrics={[
        { label: 'Applications waiting', icon: <Handshake size={24} />, tone: 'amber', value: data ? all.filter((p) => p.status === 'APPLIED').length : undefined },
        { label: 'Approved partners', icon: <UserCheck size={24} />, tone: 'green', value: data ? all.filter((p) => p.status === 'APPROVED').length : undefined },
        { label: 'Signed agreements', icon: <FileSignature size={24} />, tone: 'blue', value: data ? all.filter((p) => p.agreementRef).length : undefined },
        { label: 'Referred accounts', icon: <Users size={24} />, tone: 'purple', value: data ? all.reduce((n, p) => n + p.referrals, 0) : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All' },
        { key: 'APPLIED', label: 'Applications' },
        { key: 'APPROVED', label: 'Approved' },
        { key: 'agreements', label: 'Agreements' },
        { key: 'SUSPENDED', label: 'Suspended' },
        { key: 'REJECTED', label: 'Rejected' },
      ]}
      activeTab={tab}
      basePath="/admin/partners/directory"
      search="Search by name, email, code, country or agreement..."
      liveFilters={{ q }}
      columns={['Partner', 'Type', 'Agreement', 'Referrals', 'Earnings', 'Status', 'Action']}
      rows={rows.map((p) => [
        <span key="p" style={{ display: 'block', maxWidth: 260 }}>
          <b>{p.displayName}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {p.email ?? p.userId} · {p.country}
            {!p.payoutCountrySupported && ' (payouts unsupported)'}
          </small>
          {p.website && <small style={{ display: 'block', color: 'var(--muted)' }}>{p.website}</small>}
          {p.applicationNote && <small style={{ display: 'block', color: 'var(--muted)' }}>{p.applicationNote}</small>}
        </span>,
        <small key="k">
          {KIND_LABEL[p.kind]}
          {p.status === 'APPROVED' && (
            <>
              <br />
              Code <code>{p.code}</code>
            </>
          )}
        </small>,
        <small key="a">{p.agreementRef ? `${p.agreementRef} · ${p.agreementVersion ?? ''}${p.agreementSignedAt ? ` · ${dateTime(p.agreementSignedAt)}` : ''}` : '—'}</small>,
        p.referrals,
        <small key="e">
          <MoneyList value={p.balances.map((b) => ({ currency: b.currency, amountMinor: b.earnedMinor }))} />
        </small>,
        <span key="s">
          <StatusPill tone={PARTNER_STATUS_TONE[p.status]}>{p.status.toLowerCase()}</StatusPill>
          {p.decisionNote && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 200 }}>{p.decisionNote}</small>}
        </span>,
        me?.id === p.userId ? (
          <small key="x" style={{ color: 'var(--muted)' }}>Your own account</small>
        ) : p.status === 'REJECTED' ? (
          ''
        ) : (
          <details key="x">
            <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Decide</summary>
            <ApiForm path={`/admin/partners/${p.id}/decision`} submitLabel="Submit decision" successMessage="Decision recorded.">
              <Select name="decision" defaultValue={p.status === 'APPROVED' ? 'SUSPEND' : 'APPROVE'} aria-label="Decision">
                {p.status !== 'APPROVED' && <option value="APPROVE">Approve</option>}
                {p.status === 'APPLIED' && <option value="REJECT">Reject</option>}
                {p.status === 'APPROVED' && <option value="SUSPEND">Suspend</option>}
              </Select>
              {p.status !== 'APPROVED' && (
                <>
                  <Input name="agreementRef" data-type="optional" maxLength={200} defaultValue={p.agreementRef ?? ''} placeholder="Signed agreement reference (required to approve)" aria-label="Agreement reference" />
                  <Input name="agreementVersion" data-type="optional" maxLength={40} defaultValue={p.agreementVersion ?? ''} placeholder="Agreement version" aria-label="Agreement version" />
                </>
              )}
              <Input name="note" required minLength={5} maxLength={2000} placeholder="Reason" aria-label="Decision note" />
            </ApiForm>
          </details>
        ),
      ])}
      empty={{ icon: <Handshake size={40} />, title: data ? 'No partners here' : 'Partners unavailable', text: data ? 'Customers apply from Account → Partner program.' : 'Your account cannot read partners, or the API is unavailable.' }}
      footnote="Approvals, rejections and suspensions are audited. Suspended partners stop earning; recorded earnings stay in the ledger."
    />
  );
}
