import Link from 'next/link';
import { Handshake, Mail, TicketPercent, UserPlus } from 'lucide-react';
import { DataTable, Metric, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { adminGet } from '@/lib/admin-data';
import { type GrowthOverview, monthLabel, rate } from '@/lib/growth';

export const metadata = { title: 'Marketing Overview' };

/** Marketing Overview (V12 Marketing & Growth): promo codes, newsletter, partners and the recent funnel. */
export default async function MarketingOverviewPage() {
  const o = await adminGet<GrowthOverview>('/admin/growth/overview');
  if (!o) {
    return (
      <>
        <AdminHeader section="Marketing & Growth" title="Marketing Overview" description="Promotions, audience and acquisition." />
        <Notice tone="amber" title="Overview unavailable">
          Your account cannot read marketing data, or the API is unavailable.
        </Notice>
      </>
    );
  }
  const count = (rows: { status: string; count: number }[], s: string) => rows.find((r) => r.status === s)?.count ?? 0;
  const redeemed = o.promos.reduce((s, p) => s + p.redeemed, 0);
  const link = (href: string, label: string) => (
    <Link href={href} style={{ color: 'var(--blue)', fontSize: 13 }}>
      {label} →
    </Link>
  );
  return (
    <>
      <AdminHeader section="Marketing & Growth" title="Marketing Overview" description="Promotions, audience and acquisition from stored records." />
      {!o.stripeConfigured && (
        <div style={{ marginBottom: 16 }}>
          <Notice tone="amber" title="Stripe is not configured">
            Promo codes can be requested but not approved until online payments are configured.
          </Notice>
        </div>
      )}
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', marginBottom: 16 }}>
        <Metric label="Active promo codes" value={count(o.promos, 'ACTIVE')} icon={<TicketPercent size={22} />} tone="green" />
        <Metric label="Promo redemptions" value={redeemed.toLocaleString()} icon={<TicketPercent size={22} />} tone="blue" />
        <Metric label="Confirmed subscribers" value={count(o.newsletter, 'SUBSCRIBED').toLocaleString()} icon={<Mail size={22} />} tone="purple" />
        <Metric label="Approved partners" value={count(o.partners, 'APPROVED')} icon={<Handshake size={22} />} tone="amber" />
      </div>
      <div style={{ display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))' }}>
        <Panel title="Last three months" description="Sign-ups and first payments (UTC months)." actions={link('/admin/growth/conversion', 'Full funnel')}>
          <DataTable columns={['Month', 'Sign-ups', 'First paid', 'Rate', 'Referred']} rows={o.funnel.months.map((r) => [monthLabel(r.month), r.signups, r.firstPaid, rate(r.firstPaid, r.signups), r.referred])} />
        </Panel>
        <Panel title="Programs" description="Where each growth lever is managed.">
          <DataTable
            columns={['Area', 'Status', '']}
            rows={[
              ['Promo codes', `${count(o.promos, 'PENDING_APPROVAL')} awaiting approval`, link('/admin/growth/promos', 'Manage')],
              ['Referral & affiliate programs', `${o.activePrograms} program${o.activePrograms === 1 ? '' : 's'} in force`, link('/admin/partners/programs', 'Manage')],
              ['Newsletter', `${count(o.newsletter, 'PENDING')} pending confirmation`, link('/admin/comms/campaigns', 'Campaigns')],
              ['Announcements', 'In-app notices', link('/admin/comms/announcements', 'Manage')],
            ]}
          />
        </Panel>
      </div>
      <small style={{ color: 'var(--muted)', display: 'flex', gap: 6, alignItems: 'center', marginTop: 12 }}>
        <UserPlus size={14} /> Figures are counted from stored records; website traffic is not collected here.
      </small>
    </>
  );
}
