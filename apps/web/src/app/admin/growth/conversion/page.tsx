import { DataTable, Notice, Panel, TabNav } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { adminGet, date } from '@/lib/admin-data';
import { type Funnel, monthLabel, rate } from '@/lib/growth';

export const metadata = { title: 'Traffic & Conversion Analytics' };

const RANGES = ['3', '6', '12'];

/**
 * Traffic & Conversion Analytics (V12 Marketing & Growth): the acquisition
 * funnel by month from stored records. Website traffic is not collected by
 * AmpliVerify itself, so it is not estimated here.
 */
export default async function ConversionPage({ searchParams }: { searchParams: Promise<{ months?: string }> }) {
  const { months: m = '6' } = await searchParams;
  const months = RANGES.includes(m) ? m : '6';
  const f = await adminGet<Funnel>(`/admin/growth/funnel?months=${months}`);
  return (
    <>
      <AdminHeader section="Marketing & Growth" title="Traffic & Conversion Analytics" description={f ? `Acquisition funnel since ${date(f.since)} (UTC months).` : 'Acquisition funnel by month.'} />
      <TabNav active={months} tabs={RANGES.map((r) => ({ key: r, label: `${r} months`, href: `/admin/growth/conversion?months=${r}` }))} />
      {!f ? (
        <Notice tone="amber" title="Analytics unavailable">
          Your account cannot read growth analytics, or the API is unavailable.
        </Notice>
      ) : (
        <div style={{ display: 'grid', gap: 16, marginTop: 16 }}>
          <Panel title="Funnel by month" description="Sign-up month counts new accounts; the other columns count workspaces reaching that step for the first time in the month.">
            <DataTable
              columns={['Month', 'Sign-ups', 'First project', 'First paid invoice', 'Paid / sign-ups', 'Partner-referred', 'Newsletter confirmed']}
              rows={[
                ...f.months.map((r) => [monthLabel(r.month), r.signups.toLocaleString(), r.activated.toLocaleString(), r.firstPaid.toLocaleString(), rate(r.firstPaid, r.signups), r.referred.toLocaleString(), r.newsletter.toLocaleString()]),
                [<b key="t">Total</b>, <b key="s">{f.totals.signups.toLocaleString()}</b>, <b key="a">{f.totals.activated.toLocaleString()}</b>, <b key="p">{f.totals.firstPaid.toLocaleString()}</b>, <b key="r">{rate(f.totals.firstPaid, f.totals.signups)}</b>, <b key="x">{f.totals.referred.toLocaleString()}</b>, <b key="n">{f.totals.newsletter.toLocaleString()}</b>],
              ]}
            />
          </Panel>
          <Notice tone="blue" title="About these numbers">
            Paid / sign-ups compares counts in the same month; customers who sign up in one month and pay in another are counted in each month they reach a step. Website visits and traffic sources are not collected by AmpliVerify; use your web analytics or Search Console for traffic.
          </Notice>
        </div>
      )}
    </>
  );
}
