/**
 * How a saved address reads on its card (design screen "Addresses"). Pure.
 */
import { spacedPhone } from '../../../lib/phone';

export interface AddressText {
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  city: string;
  state: string;
  pincode: string;
  phone: string;
}

/** "12 Satellite Road, Bodakdev, near Iscon Mall": the street, then the optional area and landmark. */
export function streetLine(address: AddressText): string {
  return [address.line1, address.line2, address.landmark].filter((part) => part && part.trim()).join(', ');
}

/** "Ahmedabad, Gujarat 380015". */
export function placeLine(address: AddressText): string {
  return `${address.city}, ${address.state} ${address.pincode}`;
}

/** The phone as it reads on an address card (shared with checkout, so it lives in lib). */
export const phoneLine = spacedPhone;
