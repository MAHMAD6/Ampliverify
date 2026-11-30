import Link from 'next/link';
import { Calculator, CheckCircle2, Clock3, Layers, Percent } from 'lucide-react';
import { Field, Input, Notice, Panel, Select, Textarea } from '@/components/ui';
import { ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ, userLabel } from '@/lib/admin-data';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Commission & Payout Policy' };

type Person = { id: string; email: string; displayName: string | null };
type Rule = {
  id: string;
  scope: 'GLOBAL' | 'CATEGORY' | 'PRODUCT' | 'SELLER';
  targetKey: string | null;
  targetLabel: string;
  rateBps: number;
  minAffiliateBps: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  version: number;
  agreementRef: string | null;
  note: string;
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'RETIRED';
  decisionNote: string | null;
  inForce: boolean;
  createdAt: string;
  requester: Person | null;
  reviewer: Person | null;
};
type Data = { fallbackBps: number; categories: string[]; rules: Rule[] };

const SCOPE_LABEL = { GLOBAL: 'System / platform', CATEGORY: 'Category', PRODUCT: 'Product override', SELLER: 'Seller agreement' } as const;
const STATUS_TONE = { PENDING_APPROVAL: 'amber', ACTIVE: 'green', REJECTED: 'slate', RETIRED: 'slate' } as const;
const pct = (bps: number) => `${(bps / 100).toFixed(2)}%`;
const TITLES: Record<string, string> = { all: 'Commission & Payout Policy', GLOBAL: 'System / Platform Commission', CATEGORY: 'Category Commission Rates', PRODUCT: 'Product Commission Overrides', SELLER: 'Seller Commission Agreements', pending: 'Commission & Payout Policy' };

/**
 * Commission & Payout Policy (V12 Marketplace Management; Business Rules §3).
 * Rates resolve seller agreement → product override → category → system
 * policy. A rate applies only after a second administrator approves it (with
 * a recent two-factor sign-in); every change is prospective and each order
 * keeps the rate it was priced with. No rates are pre-filled.
 */
export default async function CommissionPolicyPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const [data, { me }] = await Promise.all([adminGet<Data>('/admin/marketplace/commission/rules'), getAppContext()]);
  const rules = data?.rules ?? [];
  const inTab = (r: Rule) => (tab === 'all' ? true : tab === 'pending' ? r.status === 'PENDING_APPROVAL' : r.scope === tab);
  const rows = rules.filter((r) => inTab(r) && matchesQ(q, r.targetLabel, r.note, r.agreementRef));
  const scopeDefault = ['GLOBAL', 'CATEGORY', 'PRODUCT', 'SELLER'].includes(tab) ? tab : 'GLOBAL';
  const global = rules.find((r) => r.scope === 'GLOBAL' && r.inForce);
  return (
    <AdminList
      section="Marketplace Management"
      title={TITLES[tab] ?? TITLES.all}
      description="Versioned platform commission rates with two-person approval. Changes apply only to orders placed after they take effect."
      about={{ title: 'Which rate applies?', text: 'Signed seller agreement first, then a product override, then the category rate, then the system rate. With no approved rule, the single rate in Marketplace Settings applies.' }}
      actions={
        <Link href="/admin/marketplace/commission/calculator" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontWeight: 600 }}>
          <Calculator size={16} /> Commission Calculator
        </Link>
      }
      metrics={[
        { label: 'System rate in force', icon: <Percent size={24} />, tone: 'blue', value: data ? (global ? pct(global.rateBps) : `${pct(data.fallbackBps)} (settings)`) : undefined },
        { label: 'Rules in force', icon: <CheckCircle2 size={24} />, tone: 'green', value: data ? rules.filter((r) => r.inForce).length : undefined },
        { label: 'Awaiting approval', icon: <Clock3 size={24} />, tone: 'amber', value: data ? rules.filter((r) => r.status === 'PENDING_APPROVAL').length : undefined },
        { label: 'Versions recorded', icon: <Layers size={24} />, tone: 'purple', value: data ? rules.length : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All rules' },
        { key: 'pending', label: 'Awaiting approval' },
        { key: 'GLOBAL', label: 'System' },
        { key: 'CATEGORY', label: 'Categories' },
        { key: 'PRODUCT', label: 'Products' },
        { key: 'SELLER', label: 'Sellers' },
      ]}
      activeTab={tab}
      basePath="/admin/marketplace/commission"
      search="Search by target, note or agreement..."
      liveFilters={{ q }}
      columns={['Applies to', 'Rate', 'Effective', 'Status', 'Requested / Reviewed', 'Action']}
      rows={rows.map((r) => [
        <span key="t" style={{ display: 'block', maxWidth: 280 }}>
          <b>{r.targetLabel}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {SCOPE_LABEL[r.scope]} · v{r.version}
            {r.agreementRef ? ` · ${r.agreementRef}` : ''}
          </small>
          <small style={{ display: 'block', color: 'var(--muted)' }}>{r.note}</small>
        </span>,
        <span key="r">
          <b>{pct(r.rateBps)}</b>
          {r.minAffiliateBps != null && <small style={{ display: 'block', color: 'var(--muted)' }}>Affiliate min {pct(r.minAffiliateBps)} (not applied yet)</small>}
        </span>,
        <small key="e">
          From {dateTime(r.effectiveFrom)}
          <br />
          {r.effectiveTo ? `Until ${dateTime(r.effectiveTo)}` : 'No end date'}
        </small>,
        <span key="s">
          <StatusPill tone={STATUS_TONE[r.status]}>{r.status === 'PENDING_APPROVAL' ? 'awaiting approval' : r.inForce ? 'in force' : r.status.toLowerCase()}</StatusPill>
          {r.decisionNote && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 200 }}>{r.decisionNote}</small>}
        </span>,
        <small key="by">
          {r.requester ? userLabel(r.requester) : '—'} · {dateTime(r.createdAt)}
          {r.reviewer && (
            <>
              <br />
              Reviewed by {userLabel(r.reviewer)}
            </>
          )}
        </small>,
        r.status !== 'PENDING_APPROVAL' ? (
          ''
        ) : me?.id === r.requester?.id ? (
          <small key="a" style={{ color: 'var(--muted)' }}>Awaiting another admin</small>
        ) : (
          <details key="a">
            <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Decide</summary>
            <ApiForm path={`/admin/marketplace/commission/rules/${r.id}/decision`} submitLabel="Submit decision" successMessage="Decision recorded.">
              <Select name="approve" data-type="bool" defaultValue="true" aria-label="Decision">
                <option value="true">Approve</option>
                <option value="false">Reject</option>
              </Select>
              <Input name="note" required minLength={5} maxLength={2000} placeholder="Approval reference or reason" aria-label="Decision note" />
            </ApiForm>
          </details>
        ),
      ])}
      empty={{ icon: <Percent size={40} />, title: data ? 'No commission rules yet' : 'Commission policy unavailable', text: data ? 'Propose the approved rates below. Nothing is charged by default.' : 'Your account cannot read marketplace policy, or the API is unavailable.' }}
      footnote="Rate changes, approvals and rejections are audited. Rule versions cannot be deleted; a new version closes the previous one at its start time."
    >
      <Notice tone="amber" title="Business decisions still open">
        Per-category rates, affiliate funding (seller, platform or split), processing-fee treatment, refund window and payout cadence need approval in the V2 decision register before checkout opens. Enter only approved values.
      </Notice>
      <Panel title="Propose a rate" description="Goes to Awaiting approval; a different administrator approves it with a recent two-factor sign-in.">
        <ApiForm path="/admin/marketplace/commission/rules" submitLabel="Submit for Approval" resetOnSuccess successMessage="Rate submitted for approval.">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <Field label="Applies to" htmlFor="cr-scope">
              <Select id="cr-scope" name="scope" defaultValue={scopeDefault}>
                <option value="GLOBAL">System / platform (all sales)</option>
                <option value="CATEGORY">Category</option>
                <option value="PRODUCT">Product override</option>
                <option value="SELLER">Seller agreement</option>
              </Select>
            </Field>
            <Field label="Target" htmlFor="cr-target" hint="Category name, listing ID or seller user ID. Empty for system.">
              <Input id="cr-target" name="targetKey" list="cr-categories" data-type="nullable" maxLength={120} />
              <datalist id="cr-categories">
                {(data?.categories ?? []).map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Field>
            <Field label="Rate (basis points)" htmlFor="cr-rate" hint="100 = 1%. Maximum 5000 (50%).">
              <Input id="cr-rate" name="rateBps" type="number" data-type="number" min={0} max={5000} step={1} required />
            </Field>
            <Field label="Starts" htmlFor="cr-from" hint="Empty = on approval.">
              <Input id="cr-from" name="effectiveFrom" type="datetime-local" data-type="date" />
            </Field>
            <Field label="Ends" htmlFor="cr-to" hint="Optional.">
              <Input id="cr-to" name="effectiveTo" type="datetime-local" data-type="date" />
            </Field>
            <Field label="Seller agreement reference" htmlFor="cr-agr" hint="Required for seller agreements.">
              <Input id="cr-agr" name="agreementRef" data-type="nullable" maxLength={200} />
            </Field>
            <Field label="Affiliate minimum (bps)" htmlFor="cr-aff" hint="Categories only; stored until affiliate funding is approved.">
              <Input id="cr-aff" name="minAffiliateBps" type="number" data-type="number" min={0} max={5000} step={1} />
            </Field>
          </div>
          <Field label="Approval note" htmlFor="cr-note">
            <Textarea id="cr-note" name="note" rows={2} required minLength={5} maxLength={2000} placeholder="Decision register reference, committee approval, ticket" />
          </Field>
        </ApiForm>
      </Panel>
    </AdminList>
  );
}
