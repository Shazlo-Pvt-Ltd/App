/**
 * How a saved address reads on its card (design screen "Addresses"). Pure.
 */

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

/**
 * Core keeps phones as "+919876543210"; an Indian mobile reads as "+91 98765 43210". Any other
 * number is shown as Core has it.
 */
export function phoneLine(phone: string): string {
  const indian = /^\+91(\d{5})(\d{5})$/.exec(phone);
  return indian ? `+91 ${indian[1]} ${indian[2]}` : phone;
}
