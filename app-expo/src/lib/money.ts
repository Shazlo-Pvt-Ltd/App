/**
 * Money arrives from Core as whole paise (integers) and stays that way. This is the only
 * place paise become rupees, and only for display; the app never does arithmetic on prices
 * that Core did not compute.
 */
const PAISE_PER_RUPEE = 100;

const whole = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
const exact = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 });

/** ₹1,59,800 style (Indian digit grouping); paise shown only when there are any. */
export function formatPaise(paise: number): string {
  if (!Number.isSafeInteger(paise)) {
    throw new Error(`Money must be whole paise, got ${paise}`);
  }
  const rupees = paise / PAISE_PER_RUPEE;
  return paise % PAISE_PER_RUPEE === 0 ? whole.format(rupees) : exact.format(rupees);
}
