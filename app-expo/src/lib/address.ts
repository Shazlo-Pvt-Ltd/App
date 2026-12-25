/** "12 Satellite Road, Ahmedabad 380015": the one line under a name on S-31 and S-36. */
export function deliveryLine(address: { line1: string; line2: string; city: string; pincode: string }): string {
  const street = [address.line1, address.line2].filter((part) => part.trim()).join(', ');
  return `${street}, ${address.city} ${address.pincode}`;
}
