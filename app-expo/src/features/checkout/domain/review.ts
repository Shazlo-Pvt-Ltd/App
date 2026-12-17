/**
 * What the review shows and when it asks Core for a new quote (design screen "Checkout"). Pure.
 * Every figure comes from Core's attempt; nothing here adds up prices.
 */
import type { AttemptReason, AttemptStatus } from './checkoutRules';

export interface SnapshotAddress {
  recipientName: string;
  phone: string;
  line1: string;
  line2: string;
  landmark: string;
  city: string;
  pincode: string;
}

export interface SavedAddress {
  id: string;
  recipientName: string;
  line1: string;
  pincode: string;
  isDefault: boolean;
}

/** "12 Satellite Road, Ahmedabad 380015" (the design's second line). */
export function deliveryLine(address: SnapshotAddress): string {
  const street = [address.line1, address.line2].filter((part) => part.trim()).join(', ');
  return `${street}, ${address.city} ${address.pincode}`;
}

/**
 * The saved address an attempt's snapshot was taken from, recognised by name, street and pincode
 * (the snapshot carries no id). Null when none matches: it was edited or deleted since.
 */
export function savedAddressOf(snapshot: SnapshotAddress, saved: readonly SavedAddress[]): string | null {
  const match = saved.find(
    (address) =>
      address.recipientName === snapshot.recipientName &&
      address.line1 === snapshot.line1 &&
      address.pincode === snapshot.pincode,
  );
  return match?.id ?? null;
}

/** The address to quote for: the one just picked, else the one on review, else the default. */
export function addressToQuote(
  picked: string | null,
  onReview: string | null,
  saved: readonly SavedAddress[],
): string | null {
  const exists = (id: string | null) => (id && saved.some((address) => address.id === id) ? id : null);
  return exists(picked) ?? exists(onReview) ?? saved.find((address) => address.isDefault)?.id ?? saved[0]?.id ?? null;
}

/** Why Core ended an attempt, as the review explains it (the key under `checkout.ended`). */
export function endedKey(status: AttemptStatus, reason: AttemptReason | null): string {
  if (status === 'EXPIRED' || reason === 'EXPIRED') return 'expired';
  switch (reason) {
    case 'CART_CHANGED':
      return 'cartChanged';
    case 'PRICE_CHANGED':
      return 'priceChanged';
    case 'STOCK_UNAVAILABLE':
      return 'soldOut';
    case 'NOT_SERVICEABLE':
      return 'notServiceable';
    case 'VENDOR_NOT_APPROVED':
      return 'shopUnavailable';
    case 'PAYMENT_UNAVAILABLE':
      return 'paymentUnavailable';
    case 'SUPERSEDED':
      return 'superseded';
    case 'CANCELLED_BY_CUSTOMER':
      return 'stopped';
    default:
      return 'other';
  }
}

/** Why Core would not quote, as the review says it (the key under `checkout.failed`). */
export function startFailureKey(code: string): string {
  switch (code) {
    case 'cart_empty':
      return 'cartEmpty';
    case 'not_found':
      return 'addressGone';
    case 'not_serviceable':
      return 'notServiceable';
    case 'payment_unavailable':
    case 'online_payments_disabled':
      return 'paymentUnavailable';
    case 'order_too_large':
      return 'tooLarge';
    case 'stock_unavailable':
      return 'soldOut';
    case 'vendor_not_approved':
      return 'shopUnavailable';
    default:
      return 'other';
  }
}
