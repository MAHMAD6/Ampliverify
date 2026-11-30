import { allocate, PRECEDENCE } from '../../src/marketplace/commission.service';

describe('commission allocation', () => {
  it('splits a price exactly: fee rounded down, seller gets the remainder', () => {
    expect(allocate(9999n, 1500)).toEqual({ platformMinor: 1499n, sellerMinor: 8500n });
    expect(allocate(1n, 5000)).toEqual({ platformMinor: 0n, sellerMinor: 1n });
    expect(allocate(4900n, 0)).toEqual({ platformMinor: 0n, sellerMinor: 4900n });
    for (const [p, r] of [[12345n, 1234], [100n, 333], [7n, 4999]] as [bigint, number][]) {
      const s = allocate(p, r);
      expect(s.platformMinor + s.sellerMinor).toBe(p);
    }
  });

  it('resolves seller agreement before product, category and system rates', () => {
    expect(PRECEDENCE).toEqual(['SELLER', 'PRODUCT', 'CATEGORY', 'GLOBAL']);
  });
});
