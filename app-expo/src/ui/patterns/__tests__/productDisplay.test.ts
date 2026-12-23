import { compactCount, priceLine, ratingLine, type CardProduct } from '../productDisplay';

describe('compactCount', () => {
  it('shows a count under a thousand as it is', () => {
    expect(compactCount(0)).toBe('0');
    expect(compactCount(1)).toBe('1');
    expect(compactCount(612)).toBe('612');
    expect(compactCount(999)).toBe('999');
  });

  it('shows thousands under ten thousand with one decimal, dropping ".0"', () => {
    expect(compactCount(1000)).toBe('1k');
    expect(compactCount(1100)).toBe('1.1k');
    expect(compactCount(2300)).toBe('2.3k');
    expect(compactCount(4000)).toBe('4k');
  });

  it('rounds larger thousands to a whole number', () => {
    expect(compactCount(12_500)).toBe('13k');
    expect(compactCount(40_000)).toBe('40k');
    expect(compactCount(999_400)).toBe('999k');
  });

  it('shows millions with one decimal, and never "1000k"', () => {
    expect(compactCount(1_200_000)).toBe('1.2m');
    expect(compactCount(1_000_000)).toBe('1m');
    expect(compactCount(999_600)).toBe('1m');
  });
});

describe('ratingLine', () => {
  it('gives the average with one decimal and the count, exact and compact', () => {
    expect(ratingLine({ rating: { average: 4.6, count: 4000 } })).toEqual({
      average: '4.6',
      count: 4000,
      compactCount: '4k',
    });
    expect(ratingLine({ rating: { average: 4, count: 3 } })).toEqual({ average: '4.0', count: 3, compactCount: '3' });
  });

  it('is null when Core sends no rating (under 3 reviews) or the product has no rating field', () => {
    expect(ratingLine({ rating: null })).toBeNull();
    expect(ratingLine({})).toBeNull();
  });

  it('is null when there are no reviews to count', () => {
    expect(ratingLine({ rating: { average: 0, count: 0 } })).toBeNull();
  });
});

describe('priceLine', () => {
  /** One unsized variant at this price and MRP. */
  const priced = (pricePaise: number, mrpPaise: number): CardProduct => ({
    id: 'p1',
    title: 'Linen Shirt',
    images: [],
    variants: [{ id: 'v1', size: null, pricePaise, mrpPaise, inStock: true }],
    minPricePaise: pricePaise,
    buyable: true,
  });

  it('rounds the discount down, so it never says more than the saving', () => {
    // 24.6% off.
    expect(priceLine(priced(75_400, 100_000), null)).toEqual({
      pricePaise: 75_400,
      mrpPaise: 100_000,
      discountPercent: 24,
    });
  });

  it('counts in whole paise, so an exact percentage is not misread as one less', () => {
    // 29% off exactly; (2900 / 10000) * 100 in floating point is 28.999….
    expect(priceLine(priced(7_100, 10_000), null).discountPercent).toBe(29);
    expect(priceLine(priced(99_000, 100_000), null).discountPercent).toBe(1);
  });

  it('shows no MRP and no discount when the saving is under 1%', () => {
    // ₹996 against ₹1,000 is 0.4% off.
    expect(priceLine(priced(99_600, 100_000), null)).toEqual({
      pricePaise: 99_600,
      mrpPaise: null,
      discountPercent: null,
    });
    // 0.5% would round to 1%; it is still under 1%.
    expect(priceLine(priced(99_500, 100_000), null)).toEqual({
      pricePaise: 99_500,
      mrpPaise: null,
      discountPercent: null,
    });
  });

  it('never says 100% off: 99.6% shows as 99%', () => {
    // ₹4 against ₹1,000.
    expect(priceLine(priced(400, 100_000), null)).toEqual({ pricePaise: 400, mrpPaise: 100_000, discountPercent: 99 });
    // A free piece with an MRP.
    expect(priceLine(priced(0, 100_000), null).discountPercent).toBe(99);
  });

  it('shows no MRP when it is not above the price', () => {
    expect(priceLine(priced(100_000, 100_000), null)).toEqual({
      pricePaise: 100_000,
      mrpPaise: null,
      discountPercent: null,
    });
    expect(priceLine(priced(100_000, 90_000), null)).toEqual({
      pricePaise: 100_000,
      mrpPaise: null,
      discountPercent: null,
    });
  });
});
