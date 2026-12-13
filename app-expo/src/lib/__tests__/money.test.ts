import { formatPaise } from '../money';

describe('formatPaise', () => {
  it('formats whole rupees with Indian digit grouping and no decimals', () => {
    expect(formatPaise(15980000)).toBe('₹1,59,800');
  });

  it('shows paise only when there are some', () => {
    expect(formatPaise(79950)).toBe('₹799.50');
  });

  it('formats zero', () => {
    expect(formatPaise(0)).toBe('₹0');
  });

  it('refuses a fractional amount, because Core only sends whole paise', () => {
    expect(() => formatPaise(10.5)).toThrow('Money must be whole paise');
  });
});
