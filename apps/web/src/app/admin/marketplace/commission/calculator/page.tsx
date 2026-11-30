import { Calculator } from 'lucide-react';
import { KeyValue, Notice, Panel } from '@/components/ui';
import { AdminHeader } from '@/components/admin/AdminParts';
import { apiSend } from '@/lib/api';
import { money } from '@/lib/finance';

export const metadata = { title: 'Commission Calculator' };

type Result = {
  currency: string;
  priceMinor: string;
  rule: { ruleId: string | null; source: string; rateBps: number; version: number | null; effectiveFrom: string | null };
  platformMinor: string;
  sellerMinor: string;
  affiliate: { applied: boolean; reason: string };
  taxNote: string;
};

const SOURCE: Record<string, string> = { SELLER: 'Seller agreement', PRODUCT: 'Product override', CATEGORY: 'Category rate', GLOBAL: 'System rate', MARKETPLACE_SETTINGS: 'Marketplace Settings (no approved rule)' };
const UUID = /^[0-9a-f-]{36}$/i;
const box = { height: 38, border: '1px solid var(--line-strong)', borderRadius: 8, padding: '0 10px', font: 'inherit', background: 'var(--surface, #fff)', color: 'inherit', minWidth: 0 } as const;

/** Commission Calculator (V12): the approved rule that would apply to a sale now and the exact split in minor units (AT-031). */
export default async function CommissionCalculatorPage({ searchParams }: { searchParams: Promise<{ listingId?: string; sellerId?: string; category?: string; price?: string; currency?: string }> }) {
  const sp = await searchParams;
  const price = sp.price ? Math.round(Number(sp.price) * 100) : NaN;
  const ready = Number.isFinite(price) && price >= 0;
  const res = ready
    ? await apiSend<Result>('POST', '/admin/marketplace/commission/calculate', {
        priceMinor: price,
        ...(sp.listingId && UUID.test(sp.listingId) ? { listingId: sp.listingId } : {}),
        ...(sp.sellerId && UUID.test(sp.sellerId) ? { sellerId: sp.sellerId } : {}),
        ...(sp.category ? { category: sp.category.slice(0, 80) } : {}),
        ...(sp.currency && /^[A-Za-z]{3}$/.test(sp.currency) ? { currency: sp.currency } : {}),
      })
    : null;
  const r = res?.ok ? res.data : null;
  return (
    <>
      <AdminHeader section="Marketplace Management" title="Commission Calculator" description="See which approved rate applies to a sale and how the price is split, before anything is charged." />
      <Panel title="Sale">
        <form style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10, alignItems: 'end' }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            Price (major units, e.g. 99.00)
            <input name="price" inputMode="decimal" defaultValue={sp.price} required style={box} />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            Listing ID (optional)
            <input name="listingId" defaultValue={sp.listingId} style={box} />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            Seller user ID (optional)
            <input name="sellerId" defaultValue={sp.sellerId} style={box} />
          </label>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            Category (optional)
            <input name="category" defaultValue={sp.category} style={box} />
          </label>
          <button type="submit" style={{ height: 38, border: 0, borderRadius: 8, background: 'var(--blue)', color: '#fff', fontWeight: 700, padding: '0 16px', display: 'inline-flex', gap: 6, alignItems: 'center', justifyContent: 'center' }}>
            <Calculator size={16} /> Calculate
          </button>
        </form>
      </Panel>
      <div style={{ height: 16 }} />
      {res && !res.ok && <Notice tone="amber">{res.message ?? 'The calculation could not be made.'}</Notice>}
      {r && (
        <Panel title="Split" description={`Rule: ${SOURCE[r.rule.source] ?? r.rule.source}${r.rule.version ? ` · version ${r.rule.version}` : ''} · ${(r.rule.rateBps / 100).toFixed(2)}%`}>
          <KeyValue label="Buyer pays (before tax)" value={money(r.priceMinor, r.currency)} />
          <KeyValue label="Platform commission" value={money(r.platformMinor, r.currency)} />
          <KeyValue label="Seller earnings" value={money(r.sellerMinor, r.currency)} />
          <KeyValue label="Affiliate award" value={r.affiliate.applied ? 'Applied' : r.affiliate.reason} />
          <p style={{ color: 'var(--muted)', fontSize: 13, marginTop: 10 }}>{r.taxNote} The platform commission is rounded down to the minor unit; the seller receives the remainder, so the parts always add up to the price.</p>
        </Panel>
      )}
    </>
  );
}
