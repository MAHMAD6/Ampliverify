import { addMoney, monthlyMinor, parsePeriod } from '../../src/finance/finance.service';

describe('finance helpers', () => {
  it('parses month periods as [start, next month) in UTC', () => {
    const p = parsePeriod('2026-02', '2026-04');
    expect(p.from.toISOString()).toBe('2026-02-01T00:00:00.000Z');
    expect(p.to.toISOString()).toBe('2026-05-01T00:00:00.000Z');
    expect(p.label).toBe('2026-02 – 2026-04');
    const single = parsePeriod('2026-11');
    expect(single.to.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(single.label).toBe('2026-11');
  });

  it('defaults to the current month and rejects bad or long periods', () => {
    const p = parsePeriod(undefined, undefined, new Date('2026-11-30T23:00:00Z'));
    expect(p.from.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(() => parsePeriod('2026-05', '2026-01')).toThrow();
    expect(() => parsePeriod('2024-01', '2026-01')).toThrow();
  });

  it('never adds different currencies together', () => {
    expect(addMoney([{ currency: 'USD', amountMinor: '100' }, { currency: 'EUR', amountMinor: '5' }], [{ currency: 'USD', amountMinor: '23' }])).toEqual([
      { currency: 'EUR', amountMinor: '5' },
      { currency: 'USD', amountMinor: '123' },
    ]);
  });

  it('normalizes annual prices to monthly recurring revenue', () => {
    expect(monthlyMinor(7900n, 'MONTHLY', 1)).toBe(7900n);
    // $758.40/year (20% annual discount on $79) → $63.20/month.
    expect(monthlyMinor(75840n, 'ANNUAL', 1)).toBe(6320n);
    expect(monthlyMinor(2900n, 'MONTHLY', 3)).toBe(8700n);
    expect(monthlyMinor(2900n, 'MONTHLY', 0)).toBe(2900n);
  });
});
