import { addressToQuote, deliveryLine, endedKey, savedAddressOf, startFailureKey } from '../domain/review';

const snapshot = {
  recipientName: 'Riya Shah',
  phone: '+919876543210',
  line1: '12 Satellite Road',
  line2: '',
  landmark: 'Near Iscon Mall',
  city: 'Ahmedabad',
  pincode: '380015',
};

const saved = [
  { id: 'work', recipientName: 'Riya at work', line1: 'Titanium City Centre', pincode: '380054', isDefault: false },
  { id: 'home', recipientName: 'Riya Shah', line1: '12 Satellite Road', pincode: '380015', isDefault: true },
];

describe('the review', () => {
  it('reads the address as the design does', () => {
    expect(deliveryLine(snapshot)).toBe('12 Satellite Road, Ahmedabad 380015');
    expect(deliveryLine({ ...snapshot, line2: 'Bodakdev' })).toBe('12 Satellite Road, Bodakdev, Ahmedabad 380015');
  });

  it('recognises the saved address a quote was taken from, or none when it has changed since', () => {
    expect(savedAddressOf(snapshot, saved)).toBe('home');
    expect(savedAddressOf({ ...snapshot, line1: '14 Satellite Road' }, saved)).toBeNull();
  });

  it('quotes for the address just picked, else the one on review, else the default, else the first', () => {
    expect(addressToQuote('work', 'home', saved)).toBe('work');
    expect(addressToQuote(null, 'work', saved)).toBe('work');
    expect(addressToQuote(null, null, saved)).toBe('home');
    expect(addressToQuote('deleted', null, saved)).toBe('home');
    expect(addressToQuote(null, null, [saved[0]!])).toBe('work');
    expect(addressToQuote(null, null, [])).toBeNull();
  });

  it('says why Core ended a review, and why it would not quote', () => {
    expect(endedKey('REJECTED', 'CART_CHANGED')).toBe('cartChanged');
    expect(endedKey('EXPIRED', 'EXPIRED')).toBe('expired');
    expect(endedKey('EXPIRED', null)).toBe('expired');
    expect(endedKey('CANCELLED', 'SUPERSEDED')).toBe('superseded');
    expect(endedKey('REJECTED', null)).toBe('other');
    expect(startFailureKey('cart_empty')).toBe('cartEmpty');
    expect(startFailureKey('not_found')).toBe('addressGone');
    expect(startFailureKey('rate_limited')).toBe('other');
  });
});
