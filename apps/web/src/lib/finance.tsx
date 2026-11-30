import type { ReactNode } from 'react';

/** Money from the API: integer minor units as a string, one entry per currency (never summed across currencies). */
export type Money = { currency: string; amountMinor: string };
export type Period = { from: string; to: string; label: string };

export type MarketplaceFinance = {
  period: Period;
  orders: number;
  gmv: Money[];
  refunded: Money[];
  netGmv: Money[];
  taxCollected: Money[];
  commissionGross: Money[];
  commissionNet: Money[];
  sellerShareNet: Money[];
  monthly: { month: string; currency: string; netGmvMinor: string; commissionNetMinor: string; orders: number }[];
  byCategory: { category: string; currency: string; netGmvMinor: string; commissionNetMinor: string; orders: number }[];
};

/** Formats integer minor units in the currency's own exponent (USD 2, JPY 0, KWD 3). */
export function money(amountMinor: string | number | bigint, currency: string) {
  const fmt = new Intl.NumberFormat('en-US', { style: 'currency', currency });
  const digits = fmt.resolvedOptions().maximumFractionDigits ?? 2;
  const minor = BigInt(amountMinor);
  const neg = minor < 0n;
  const abs = neg ? -minor : minor;
  const scale = 10n ** BigInt(digits);
  const whole = abs / scale;
  const frac = abs % scale;
  // Format the whole part with grouping, then append the exact fraction (no float rounding).
  const parts = fmt.formatToParts(Number(whole));
  const text = parts
    .filter((p) => p.type !== 'fraction' && p.type !== 'decimal')
    .map((p) => p.value)
    .join('');
  const out = digits ? text.replace(/(\d)(?!.*\d)/, `$1.${frac.toString().padStart(digits, '0')}`) : text;
  return neg ? `-${out}` : out;
}

/** One line per currency; an empty list renders as "—". */
export function MoneyList({ value, empty = '—' }: { value?: Money[] | null; empty?: ReactNode }) {
  if (!value || !value.length) return <>{empty}</>;
  return (
    <>
      {value.map((m) => (
        <span key={m.currency} style={{ display: 'block' }}>
          {money(m.amountMinor, m.currency)}
        </span>
      ))}
    </>
  );
}

/** Text for metric cards: "US$1,234.00 · €12.00". */
export const moneyText = (value?: Money[] | null) => (value && value.length ? value.map((m) => money(m.amountMinor, m.currency)).join(' · ') : '—');

export const monthOf = (v?: string) => (v && /^\d{4}-\d{2}$/.test(v) ? v : undefined);

export function periodQuery(from?: string, to?: string) {
  const q = new URLSearchParams();
  if (monthOf(from)) q.set('from', from!);
  if (monthOf(to)) q.set('to', to!);
  const s = q.toString();
  return s ? `?${s}` : '';
}

const box = { height: 38, border: '1px solid var(--line-strong)', borderRadius: 8, padding: '0 10px', font: 'inherit', background: 'var(--surface, #fff)', color: 'inherit' } as const;

/** GET form choosing a month range (at most 12 months). */
export function PeriodForm({ from, to, label, extra }: { from?: string; to?: string; label?: string; extra?: Record<string, string | undefined> }) {
  return (
    <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
      {Object.entries(extra ?? {}).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      <label style={{ fontSize: 13, color: 'var(--muted)' }} htmlFor="period-from">
        From
      </label>
      <input id="period-from" type="month" name="from" defaultValue={monthOf(from)} style={box} />
      <label style={{ fontSize: 13, color: 'var(--muted)' }} htmlFor="period-to">
        To
      </label>
      <input id="period-to" type="month" name="to" defaultValue={monthOf(to)} style={box} />
      <button type="submit" style={{ height: 38, border: 0, borderRadius: 8, background: 'var(--blue)', color: '#fff', fontWeight: 700, padding: '0 16px' }}>
        Show
      </button>
      {label && <small style={{ color: 'var(--muted)' }}>Showing {label} (UTC)</small>}
    </form>
  );
}
