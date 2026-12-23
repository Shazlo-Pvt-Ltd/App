/**
 * Core keeps phones as "+919876543210"; an Indian mobile reads as "+91 98765 43210". Any other
 * number is shown as Core has it. Used wherever an address is shown (Addresses, checkout).
 */
export function spacedPhone(phone: string): string {
  const indian = /^\+91(\d{5})(\d{5})$/.exec(phone);
  return indian ? `+91 ${indian[1]} ${indian[2]}` : phone;
}
