export type PromoOffer = {
  id: string;
  code: string;
  name: string;
  percentOffBps: number | null;
  amountOffMinor: string | null;
  currency: string | null;
  duration: 'ONCE' | 'REPEATING' | 'FOREVER';
  durationMonths: number | null;
  maxRedemptions: number | null;
  expiresAt: string | null;
  firstTimeOnly: boolean;
  status: 'PENDING_APPROVAL' | 'ACTIVE' | 'REJECTED' | 'DEACTIVATED';
  note: string;
  requestedBy: string;
  reviewedBy: string | null;
  decisionNote: string | null;
  providerPromotionCodeId: string | null;
  timesRedeemed: number;
  syncedAt: string | null;
  createdAt: string;
};
export type FunnelMonth = { month: string; signups: number; activated: number; firstPaid: number; referred: number; newsletter: number };
export type Funnel = { since: string; months: FunnelMonth[]; totals: Omit<FunnelMonth, 'month'> };
export type GrowthOverview = {
  stripeConfigured: boolean;
  promos: { status: PromoOffer['status']; count: number; redeemed: number }[];
  newsletter: { status: string; count: number }[];
  partners: { status: string; count: number }[];
  activePrograms: number;
  funnel: Funnel;
};

export const PROMO_TONE = { PENDING_APPROVAL: 'amber', ACTIVE: 'green', REJECTED: 'red', DEACTIVATED: 'slate' } as const;

export function discountLabel(p: Pick<PromoOffer, 'percentOffBps' | 'amountOffMinor' | 'currency' | 'duration' | 'durationMonths'>) {
  const off = p.percentOffBps !== null ? `${(p.percentOffBps / 100).toLocaleString(undefined, { maximumFractionDigits: 2 })}% off` : `${(Number(p.amountOffMinor) / 100).toLocaleString(undefined, { style: 'currency', currency: p.currency ?? 'USD' })} off`;
  const span = p.duration === 'ONCE' ? 'first payment' : p.duration === 'FOREVER' ? 'every payment' : `${p.durationMonths} months`;
  return `${off} · ${span}`;
}

export const rate = (a: number, b: number) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '—');
export const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
