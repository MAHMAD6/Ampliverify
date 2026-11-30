import { CheckCircle2, Clock3, Tag, TicketPercent } from 'lucide-react';
import { Field, Input, Notice, Panel, Select } from '@/components/ui';
import { ActionButton, ApiForm } from '@/components/ui/actions';
import { AdminList, StatusPill } from '@/components/admin/AdminList';
import { adminGet, dateTime, matchesQ } from '@/lib/admin-data';
import { discountLabel, PROMO_TONE, type PromoOffer } from '@/lib/growth';
import { getAppContext } from '@/lib/project';

export const metadata = { title: 'Promo Codes & Offers' };

/**
 * Promo Codes & Offers (V12 Marketing & Growth). A code is requested by one
 * administrator and approved by another with a recent two-factor sign-in;
 * only then is it created in Stripe, where subscription checkout accepts it.
 */
export default async function PromoCodesPage({ searchParams }: { searchParams: Promise<{ tab?: string; q?: string }> }) {
  const { tab = 'all', q } = await searchParams;
  const [data, { me }] = await Promise.all([adminGet<PromoOffer[]>('/admin/growth/promos'), getAppContext()]);
  const all = data ?? [];
  const rows = all.filter((p) => (tab === 'all' ? true : p.status === tab) && matchesQ(q, p.code, p.name, p.note));
  return (
    <AdminList
      section="Marketing & Growth"
      title="Promo Codes & Offers"
      description="Subscription discount codes. Each is approved by a second administrator before it exists in Stripe."
      about={{ title: 'Where can customers use a code?', text: 'At subscription checkout (Stripe Checkout accepts promotion codes). Redemption counts are read from Stripe hourly or when you refresh them here. Deactivating a code stops new redemptions; discounts already applied continue for their duration.' }}
      actions={
        <ActionButton path="/admin/growth/promos/sync" size="sm" variant="secondary" revalidate={['/admin/growth/promos']} successMessage="Redemption counts refreshed from Stripe.">
          Refresh redemptions
        </ActionButton>
      }
      metrics={[
        { label: 'Active codes', icon: <CheckCircle2 size={24} />, tone: 'green', value: data ? all.filter((p) => p.status === 'ACTIVE').length : undefined },
        { label: 'Awaiting approval', icon: <Clock3 size={24} />, tone: 'amber', value: data ? all.filter((p) => p.status === 'PENDING_APPROVAL').length : undefined },
        { label: 'Redemptions', icon: <TicketPercent size={24} />, tone: 'blue', value: data ? all.reduce((s, p) => s + p.timesRedeemed, 0).toLocaleString() : undefined },
      ]}
      tabs={[
        { key: 'all', label: 'All' },
        { key: 'PENDING_APPROVAL', label: 'Awaiting approval' },
        { key: 'ACTIVE', label: 'Active' },
        { key: 'DEACTIVATED', label: 'Deactivated' },
        { key: 'REJECTED', label: 'Rejected' },
      ]}
      activeTab={tab}
      basePath="/admin/growth/promos"
      search="Search by code, name or note..."
      liveFilters={{ q }}
      columns={['Code', 'Discount', 'Limits', 'Redeemed', 'Status', 'Action']}
      rows={rows.map((p) => [
        <span key="c" style={{ display: 'block', maxWidth: 240 }}>
          <b style={{ fontFamily: 'var(--font-mono, monospace)' }}>{p.code}</b>
          <small style={{ display: 'block', color: 'var(--muted)' }}>
            {p.name} · {dateTime(p.createdAt)}
          </small>
          <small style={{ display: 'block', color: 'var(--muted)' }}>{p.note}</small>
        </span>,
        <small key="d">{discountLabel(p)}</small>,
        <small key="l">
          {p.maxRedemptions ? `Up to ${p.maxRedemptions} uses` : 'No use limit'}
          <br />
          {p.expiresAt ? `Expires ${dateTime(p.expiresAt)}` : 'No expiry'}
          {p.firstTimeOnly && (
            <>
              <br />
              First purchase only
            </>
          )}
        </small>,
        <small key="r">
          {p.timesRedeemed.toLocaleString()}
          {p.syncedAt && <span style={{ display: 'block', color: 'var(--muted)' }}>as of {dateTime(p.syncedAt)}</span>}
        </small>,
        <span key="s">
          <StatusPill tone={PROMO_TONE[p.status]}>{p.status === 'PENDING_APPROVAL' ? 'awaiting approval' : p.status.toLowerCase()}</StatusPill>
          {p.decisionNote && <small style={{ display: 'block', color: 'var(--muted)', maxWidth: 200 }}>{p.decisionNote}</small>}
        </span>,
        p.status === 'PENDING_APPROVAL' ? (
          me?.id === p.requestedBy ? (
            <small key="a" style={{ color: 'var(--muted)' }}>
              Awaiting another admin
            </small>
          ) : (
            <details key="a">
              <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Decide</summary>
              <ApiForm path={`/admin/growth/promos/${p.id}/decision`} submitLabel="Submit decision" successMessage="Decision recorded." revalidate={['/admin/growth/promos']}>
                <Select name="approve" data-type="bool" defaultValue="true" aria-label="Decision">
                  <option value="true">Approve and create in Stripe</option>
                  <option value="false">Reject</option>
                </Select>
                <Input name="note" required minLength={5} maxLength={2000} placeholder="Budget or approval reference" aria-label="Decision note" />
              </ApiForm>
            </details>
          )
        ) : p.status === 'ACTIVE' ? (
          <details key="a">
            <summary style={{ cursor: 'pointer', color: 'var(--blue)', fontSize: 13 }}>Deactivate</summary>
            <ApiForm path={`/admin/growth/promos/${p.id}/deactivate`} submitLabel="Deactivate" successMessage="Code deactivated." revalidate={['/admin/growth/promos']}>
              <Input name="reason" required minLength={5} maxLength={1000} placeholder="Reason" aria-label="Reason" />
            </ApiForm>
          </details>
        ) : (
          ''
        ),
      ])}
      empty={{ icon: <Tag size={40} />, title: data ? 'No promo codes yet' : 'Promo codes unavailable', text: data ? 'Request the first code below.' : 'Your account cannot read promo codes, or the API is unavailable.' }}
      footnote="Requests, approvals and deactivations are audited. Codes cannot be deleted or reused."
    >
      <Notice tone="amber" title="Discounts change revenue">
        Request only offers that marketing and finance have agreed. The approved annual discount (20%) is part of plan pricing, not a promo code.
      </Notice>
      <Panel title="Request a promo code" description="Fill in either a percentage or a fixed amount. A different administrator approves it.">
        <ApiForm path="/admin/growth/promos" submitLabel="Submit for Approval" resetOnSuccess successMessage="Promo code submitted for approval." revalidate={['/admin/growth/promos']}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <Field label="Code" htmlFor="pc-code" hint="Customers type this. 3–40 characters.">
              <Input id="pc-code" name="code" required pattern="[A-Za-z0-9][A-Za-z0-9_\-]{2,39}" maxLength={40} />
            </Field>
            <Field label="Name" htmlFor="pc-name">
              <Input id="pc-name" name="name" required minLength={2} maxLength={120} />
            </Field>
            <Field label="Percent off (basis points)" htmlFor="pc-pct" hint="2000 = 20%. Leave empty for a fixed amount.">
              <Input id="pc-pct" name="percentOffBps" type="number" data-type="number" min={1} max={10000} step={1} />
            </Field>
            <Field label="Amount off (minor units)" htmlFor="pc-amt" hint="500 = $5.00. Leave empty for a percentage.">
              <Input id="pc-amt" name="amountOffMinor" type="number" data-type="number" min={1} step={1} />
            </Field>
            <Field label="Currency" htmlFor="pc-cur" hint="For fixed amounts.">
              <Input id="pc-cur" name="currency" pattern="[A-Za-z]{3}" maxLength={3} defaultValue="USD" data-type="nullable" />
            </Field>
            <Field label="Applies to" htmlFor="pc-dur">
              <Select id="pc-dur" name="duration" defaultValue="ONCE">
                <option value="ONCE">First payment</option>
                <option value="REPEATING">A number of months</option>
                <option value="FOREVER">Every payment</option>
              </Select>
            </Field>
            <Field label="Months" htmlFor="pc-months" hint="Only for 'a number of months'.">
              <Input id="pc-months" name="durationMonths" type="number" data-type="number" min={1} max={36} step={1} />
            </Field>
            <Field label="Use limit" htmlFor="pc-max" hint="Empty = unlimited.">
              <Input id="pc-max" name="maxRedemptions" type="number" data-type="number" min={1} step={1} />
            </Field>
            <Field label="Expires (UTC)" htmlFor="pc-exp" hint="Empty = no expiry.">
              <Input id="pc-exp" name="expiresAt" type="datetime-local" data-type="utc" />
            </Field>
            <Field label="First purchase only" htmlFor="pc-first">
              <input id="pc-first" name="firstTimeOnly" type="checkbox" />
            </Field>
          </div>
          <Field label="Approval note" htmlFor="pc-note">
            <Input id="pc-note" name="note" required minLength={5} maxLength={2000} placeholder="Campaign, budget owner, ticket" />
          </Field>
        </ApiForm>
      </Panel>
    </AdminList>
  );
}
