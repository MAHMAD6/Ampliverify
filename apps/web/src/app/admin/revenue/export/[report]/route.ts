import { getAccessToken } from '@/lib/session';

const API_URL = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const REPORTS = new Set(['subscription-invoices', 'credit-purchases', 'marketplace-orders', 'seller-ledger', 'vendor-payouts']);
const MONTH = /^\d{4}-\d{2}$/;

/** Finance CSV download (the API checks `finance.export` and audits each export). */
export async function GET(req: Request, { params }: { params: Promise<{ report: string }> }) {
  const { report } = await params;
  if (!REPORTS.has(report)) return new Response('Unknown report.', { status: 404 });
  const token = await getAccessToken();
  if (!token) return new Response('Please sign in.', { status: 401 });
  const url = new URL(req.url);
  const q = new URLSearchParams();
  for (const k of ['from', 'to']) {
    const v = url.searchParams.get(k);
    if (v && MONTH.test(v)) q.set(k, v);
  }
  const res = await fetch(`${API_URL}/api/v1/admin/finance/exports/${report}${q.size ? `?${q}` : ''}`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  if (!res.ok) return new Response(res.status === 403 ? 'You do not have permission to export financial reports.' : 'Export failed.', { status: res.status });
  const disposition = res.headers.get('content-disposition') ?? `attachment; filename="ampliverify-${report}.csv"`;
  return new Response(await res.text(), { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': disposition, 'cache-control': 'no-store' } });
}
