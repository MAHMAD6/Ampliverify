import { Download, FileSpreadsheet } from 'lucide-react';
import { ButtonLink } from '@/components/ui';
import { AdminList } from '@/components/admin/AdminList';
import { PeriodForm, periodQuery } from '@/lib/finance';

export const metadata = { title: 'Financial Reports & Exports' };

const REPORTS: [string, string, string][] = [
  ['subscription-invoices', 'Subscription invoices', 'Every invoice created in the period with its Stripe invoice ID, status and total.'],
  ['credit-purchases', 'Credit purchases', 'Credit pack payments with the Stripe payment ID, credits and amount.'],
  ['marketplace-orders', 'Marketplace orders', 'Orders with price, tax, platform fee and refunds (GMV is not revenue).'],
  ['seller-ledger', 'Seller ledger', 'Append-only seller earnings entries: sales, fees, refunds, payouts, adjustments.'],
  ['vendor-payouts', 'Vendor payouts', 'Payout requests with approval, Stripe transfer and payment dates.'],
];

/**
 * Financial Reports & Exports (V12; AT-050). CSV files for accounting. Needs
 * the `finance.export` permission; personal data is limited to internal IDs
 * and workspace names; every download is recorded in the audit log.
 */
export default async function ReportsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const { from, to } = await searchParams;
  const q = periodQuery(from, to);
  return (
    <AdminList
      section="Revenue & Financial Management"
      title="Financial Reports & Exports"
      description="Download period reports as CSV for accounting and audit."
      about={{ title: 'Controlled exports', text: 'Downloads need the finance.export permission and are audited. Files contain IDs rather than customer names or emails; spreadsheet formulas are neutralized.' }}
      basePath="/admin/revenue/reports"
      search="Reports"
      columns={['Report', 'Contents', '']}
      rows={REPORTS.map(([key, name, text]) => [
        <b key="n">{name}</b>,
        <small key="t">{text}</small>,
        <ButtonLink key="d" href={`/admin/revenue/export/${key}${q}`} variant="outline" size="sm" icon={<Download size={14} />}>
          CSV
        </ButtonLink>,
      ])}
      empty={{ icon: <FileSpreadsheet size={40} />, title: 'No reports', text: '' }}
      footnote="Periods are whole UTC months, at most 12 months per file and 50,000 rows per report."
    >
      <PeriodForm from={from} to={to} />
    </AdminList>
  );
}
