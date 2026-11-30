import { CheckCircle2, Clock3, Layers, Percent } from 'lucide-react';
import { Field, Input, Notice, Panel, Select, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { money } from '@/lib/finance';
import { KIND_LABEL, pct, PROGRAM_STATUS_TONE, ReferralProgram } from '@/lib/partners';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Referral Commission Rules' };

/**
 * Referral Commission Rules (V12 Partnerships & Affiliates). Versioned
 * programs per partner type; a program takes effect only after a second
 * administrator approves it with a recent two-factor sign-in, and approving
 * a new version retires the previous one. No rates are pre-filled: partner
 * terms are an open business decision.
 */
export default async function PartnerProgramsPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const [data, { me }] = await Promise.all([adminGet<ReferralProgram[]>('/admin/partners/programs'), getAppContext()]);
  const all = data ?? [];
  const inTab = (p: ReferralProgram) => (tab === 'all' ? true : tab === 'pending' ? p.status === 'PENDING_APPROVAL' : p.kind === tab);
  const rows = all.filter((p) => inTab(p) && matchesQ(q, p.name, p.note));
  return (
    <AdminList
      section="Partnerships & Affiliates"
      title="Referral Commission Rules"
      description="Versioned partner programs: rate, earning window, hold period and payout minimum, each activated by a second administrator."
      about={{ title: 'What does a program control?', text: 'The rate applied to paid subscription invoices excluding tax, for how many months after sign-up (empty = first invoice only), how long earnings are held for refunds, and the payout minimum. With no payout minimum, partner payouts stay closed.' }}
      metrics={[
        { label: 'Programs in force', icon: <CheckCircle2 size={24} />, tone: 'green', value: data ? all.filter((p) => p.status === 'ACTIVE').length : undefined },
        { label: 'Awaiting approval', icon: <Clock3 size={24} />, tone: 'amber', value: data ? all.filter((p) => p.status === 'PENDING_APPROVAL').length : undefined },
        { label: 'Versions recorded', icon: <Layers size={24} />, tone: 'purple', value: data ? all.length : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All programs' },
        { key: 'pending', label: 'Awaiting approval' },
        { key: 'REFERRAL', label: 'Subscription referral' },
        { key: 'AFFILIATE', label: 'Marketplace affiliate' },
      ]}
      activeTab={tab}
      basePath="/admin/partners/programs"
      search="Search by name or note..."
      liveFilters={{ q }}
      columns={['Program', 'Rate', 'Window & hold', 'Payout minimum', 'Status', 'Action']}
      rows={rows.map((p) => [
        <span key="n" style={{ display: 'block', maxWidth: 280 }}>
          <b>{p.name}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {KIND_LABEL[p.kind]} · v{p.version} · {dateTime(p.createdAt)}
          </small>
          <small style={{ display: 'block', color: 'var(--muted)' }}>{p.note}</small>
        </span>,
        <b key="r">{pct(p.rateBps)}</b>,
        <small key="w">
          {p.durationMonths ? `${p.durationMonths} months after sign-up` : 'First paid invoice only'}
          <br />
          Held {p.holdDays} days
        </small>,
        <small key="t">{p.payoutThresholdMinor != null ? money(p.payoutThresholdMinor, p.currency) : 'Payouts closed'}</small>,
        <span key="s">
          <StatusPill tone={PROGRAM_STATUS_TONE[p.status]}>{p.status === 'PENDING_APPROVAL' ? 'awaiting approval' : p.status === 'ACTIVE' ? 'in force' : p.status.toLowerCase()}</StatusPill>
          {p.decisionNote && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 200 }}>{p.decisionNote}</small>}
        </span>,
        p.status !== 'PENDING_APPROVAL' ? (
          ''
        ) : me?.id === p.requestedBy ? (
          <small key="a" style={{ color: 'var(--muted)' }}>Awaiting another admin</small>
        ) : (
          <details key="a">
            <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Decide</summary>
            <ApiForm path={`/admin/partners/programs/${p.id}/decision`} submitLabel="Submit decision" successMessage="Decision recorded.">
              <Select name="approve" data-type="bool" defaultValue="true" aria-label="Decision">
                <option value="true">Approve</option>
                <option value="false">Reject</option>
              </Select>
              <Input name="note" required minLength={5} maxLength={2000} placeholder="Approval reference or reason" aria-label="Decision note" />
            </ApiForm>
          </details>
        ),
      ])}
      empty={{ icon: <Percent size={40} />, title: data ? 'No partner programs yet' : 'Programs unavailable', text: data ? 'Propose the approved partner terms below. Partners earn nothing until a program is approved.' : 'Your account cannot read partner programs, or the API is unavailable.' }}
      footnote="Program requests and decisions are audited. Versions cannot be deleted; earnings record the program version they were calculated with."
    >
      <Notice tone="amber" title="Partner terms are an open decision">
        Referral rate, earning window, hold period, payout minimum and payout method for partners are still open in the V2 decision register. Enter only approved values; leave the payout minimum empty to keep partner payouts closed.
      </Notice>
      <Panel title="Propose a program version" description="Goes to Awaiting approval; a different administrator approves it with a recent two-factor sign-in.">
        <ApiForm path="/admin/partners/programs" submitLabel="Submit for Approval" resetOnSuccess successMessage="Program submitted for approval.">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <Field label="Partner type" htmlFor="pp-kind">
              <Select id="pp-kind" name="kind" defaultValue={tab === 'AFFILIATE' ? 'AFFILIATE' : 'REFERRAL'}>
                <option value="REFERRAL">Subscription referral</option>
                <option value="AFFILIATE">Marketplace affiliate</option>
              </Select>
            </Field>
            <Field label="Name" htmlFor="pp-name">
              <Input id="pp-name" name="name" required minLength={2} maxLength={120} />
            </Field>
            <Field label="Rate (basis points)" htmlFor="pp-rate" hint="100 = 1%. Maximum 5000 (50%).">
              <Input id="pp-rate" name="rateBps" type="number" data-type="number" min={0} max={5000} step={1} required />
            </Field>
            <Field label="Earning window (months)" htmlFor="pp-dur" hint="Empty = first paid invoice only.">
              <Input id="pp-dur" name="durationMonths" type="number" data-type="number" min={1} max={60} step={1} />
            </Field>
            <Field label="Hold (days)" htmlFor="pp-hold" hint="Earnings become available after this.">
              <Input id="pp-hold" name="holdDays" type="number" data-type="number" min={0} max={180} step={1} required />
            </Field>
            <Field label="Payout minimum (minor units)" htmlFor="pp-min" hint="E.g. 5000 = $50.00. Empty keeps payouts closed.">
              <Input id="pp-min" name="payoutThresholdMinor" type="number" data-type="number" min={0} step={1} />
            </Field>
            <Field label="Currency" htmlFor="pp-cur">
              <Input id="pp-cur" name="currency" required pattern="[A-Za-z]{3}" defaultValue="USD" maxLength={3} />
            </Field>
          </div>
          <Field label="Approval note" htmlFor="pp-note">
            <Textarea id="pp-note" name="note" rows={2} required minLength={5} maxLength={2000} placeholder="Decision register reference, committee approval, ticket" />
          </Field>
        </ApiForm>
      </Panel>
    </AdminList>
  );
}
