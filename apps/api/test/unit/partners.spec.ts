import { partnerEarning } from '../../src/partners/partners.service';

describe('partner earnings', () => {
  it('rounds down to the minor unit and never exceeds the basis', () => {
    expect(partnerEarning(7900n, 2000)).toBe(1580n);
    expect(partnerEarning(9999n, 1500)).toBe(1499n);
    expect(partnerEarning(1n, 5000)).toBe(0n);
    expect(partnerEarning(4900n, 0)).toBe(0n);
    for (const [b, r] of [[12345n, 1234], [100n, 333], [7n, 4999]] as [bigint, number][]) expect(partnerEarning(b, r) <= b).toBe(true);
  });
});
