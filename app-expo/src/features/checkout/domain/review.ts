/**
 * What the review shows and when it asks Core for a new quote (design screen "Checkout"). Pure.
 * Every figure comes from Core's attempt; nothing here adds up prices.
 */
import type { AttemptReason, AttemptStatus } from './checkoutRules';

/** Every field Core copies from a saved address into a quote (shazlo/orders/checkout.py, address_snapshot). */
export interface AddressFields {
  recipientName: string;
  phone: string;
  line1: string;
  /** A blank line2 or landmark is null on a saved address and '' in Core's copy. */
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
}

/** Core's copy of the address in a quote, taken when the quote was asked for. */
export interface SnapshotAddress extends AddressFields {
  line2: string;
  landmark: string;
}

export interface SavedAddress extends AddressFields {
  id: string;
  isDefault: boolean;
}

const COPIED_FIELDS = [
  'recipientName',
  'phone',
  'line1',
  'line2',
  'landmark',
  'city',
  'state',
  'pincode',
] as const satisfies readonly (keyof AddressFields)[];

/** An address as Core copies it into a quote, every field (blanks as ''): an edit to any changes it. */
export function addressFingerprint(address: AddressFields): string {
  return JSON.stringify(COPIED_FIELDS.map((field) => address[field] ?? ''));
}

/** The fingerprint of the saved address `addressId` as it is now; null when it is not saved. */
export function fingerprintOf(addressId: string, saved: readonly SavedAddress[]): string | null {
  const address = saved.find((candidate) => candidate.id === addressId);
  return address ? addressFingerprint(address) : null;
}

/**
 * Whether the saved address `addressId` was edited since a quote was asked for it. `askedFrom` is
 * its fingerprint then (null when not known). Only the saved address is compared, never Core's copy:
 * a copy that reads differently (spelled the way Core keeps it, say) can then never ask again and
 * again. A deleted address is not "edited": another one is quoted instead.
 */
export function editedSince(addressId: string, askedFrom: string | null, saved: readonly SavedAddress[]): boolean {
  const now = fingerprintOf(addressId, saved);
  return askedFrom !== null && now !== null && now !== askedFrom;
}

/**
 * Whether Core's copy in a quote reads as the saved address `addressId` does now, every field. Only
 * for a quote with no record of the address as it was when asked for (one resumed from an earlier
 * run of the app): once asked for again, `editedSince` decides.
 */
export function copyIsCurrent(snapshot: SnapshotAddress, addressId: string, saved: readonly SavedAddress[]): boolean {
  return fingerprintOf(addressId, saved) === addressFingerprint(snapshot);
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

/** A size and how many of it, as a line of the bag or of a quote holds it. */
export interface Piece {
  variantId: string;
  quantity: number;
}

/** Whether a quote and the bag hold the same sizes and numbers, in any order. */
export function sameBag(quote: readonly Piece[], bag: readonly Piece[]): boolean {
  const key = (pieces: readonly Piece[]) => JSON.stringify(pieces.map((p) => `${p.variantId}:${p.quantity}`).sort());
  return key(quote) === key(bag);
}
