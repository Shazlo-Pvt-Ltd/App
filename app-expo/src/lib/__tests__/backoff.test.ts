import { fullJitterDelayMs, retryAfterDelayMs } from '../backoff';

describe('fullJitterDelayMs', () => {
  const options = { baseMs: 500, capMs: 8000 };

  it('grows the ceiling exponentially with the attempt', () => {
    const always = () => 0.999999;
    expect(fullJitterDelayMs(0, { ...options, random: always })).toBe(499);
    expect(fullJitterDelayMs(2, { ...options, random: always })).toBe(1999);
  });

  it('never exceeds the cap', () => {
    expect(fullJitterDelayMs(30, { ...options, random: () => 0.999999 })).toBeLessThan(8000);
  });

  it('can be zero, which is what spreads retries out', () => {
    expect(fullJitterDelayMs(3, { ...options, random: () => 0 })).toBe(0);
  });
});

describe('retryAfterDelayMs', () => {
  it('waits at least the server hint and at most 20% more', () => {
    expect(retryAfterDelayMs(3000, 30000, () => 0)).toBe(3000);
    expect(retryAfterDelayMs(3000, 30000, () => 1)).toBe(3600);
  });

  it('caps a very long hint', () => {
    expect(retryAfterDelayMs(120000, 30000, () => 0)).toBe(30000);
  });
});
