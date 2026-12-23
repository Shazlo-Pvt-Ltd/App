/**
 * Full-jitter exponential backoff: a random delay between 0 and min(cap, base * 2^attempt).
 * Jitter spreads retries from many phones so they do not hit Core in step after an outage.
 */

export interface BackoffOptions {
  baseMs: number;
  capMs: number;
  /** Injected for tests; defaults to Math.random. */
  random?: () => number;
}

export function fullJitterDelayMs(attempt: number, options: BackoffOptions): number {
  const { baseMs, capMs, random = Math.random } = options;
  const exponent = Math.max(0, Math.floor(attempt));
  const ceiling = Math.min(capMs, baseMs * 2 ** exponent);
  return Math.floor(random() * ceiling);
}

/**
 * The delay to honour a server's "retry after" hint: the hint plus up to 20% jitter, so
 * phones that were refused together do not retry together. Never above `capMs`.
 */
export function retryAfterDelayMs(retryAfterMs: number, capMs: number, random: () => number = Math.random): number {
  const jitter = retryAfterMs * 0.2 * random();
  return Math.min(capMs, Math.ceil(retryAfterMs + jitter));
}
