import {
  addressFingerprint,
  addressToQuote,
  copyIsCurrent,
  deliveryLine,
  editedSince,
  endedKey,
  fingerprintOf,
  savedAddressOf,
  startFailureKey,
} from '../domain/review';

const snapshot = {
  recipientName: 'Riya Shah',
  phone: '+919876543210',
  line1: '12 Satellite Road',
  line2: '',
  landmark: 'Near Iscon Mall',
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: '380015',
};

const work = {
  id: 'work',
  recipientName: 'Riya at work',
  phone: '+919812345678',
  line1: 'Titanium City Centre',
  line2: null,
  landmark: null,
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: '380054',
  isDefault: false,
};
// As Addresses saves it: a blank line2 is null, where Core's copy has ''.
const home = { ...snapshot, id: 'home', line2: null, isDefault: true };
const saved = [work, home];

describe('the review', () => {
  it('reads the address as the design does', () => {
    expect(deliveryLine(snapshot)).toBe('12 Satellite Road, Ahmedabad 380015');
    expect(deliveryLine({ ...snapshot, line2: 'Bodakdev' })).toBe('12 Satellite Road, Bodakdev, Ahmedabad 380015');
  });

  it('recognises the saved address a quote was taken from, or none when it has changed since', () => {
    expect(savedAddressOf(snapshot, saved)).toBe('home');
    expect(savedAddressOf({ ...snapshot, line1: '14 Satellite Road' }, saved)).toBeNull();
  });

  it('sees an edit to any field Core copies into a quote, and none in a blank written either way', () => {
    const asked = addressFingerprint(home);
    expect(fingerprintOf('home', saved)).toBe(asked);
    expect(fingerprintOf('gone', saved)).toBeNull();
    // A blank line2 is null on the saved address and '' in Core's copy: the same address.
    expect(addressFingerprint(snapshot)).toBe(asked);
    const edits = [
      { recipientName: 'Riya S' },
      { phone: '+919999900000' },
      { line1: '14 Satellite Road' },
      { line2: 'Bodakdev' },
      { landmark: null },
      { city: 'Gandhinagar' },
      { state: 'Rajasthan' },
      { pincode: '380016' },
    ];
    for (const edit of edits) {
      expect(addressFingerprint({ ...home, ...edit })).not.toBe(asked);
    }
  });

  it('tells when the saved address a quote was asked for has been edited since', () => {
    const asked = addressFingerprint(home);
    expect(editedSince('home', asked, saved)).toBe(false);
    expect(editedSince('home', asked, [work, { ...home, phone: '+919999900000' }])).toBe(true);
    // Not known how it was, or deleted since (another address is quoted then): not "edited".
    expect(editedSince('home', null, [work, { ...home, phone: '+919999900000' }])).toBe(false);
    expect(editedSince('home', asked, [work])).toBe(false);
  });

  it("checks Core's copy in a quote resumed from before against the saved address, every field", () => {
    expect(copyIsCurrent(snapshot, 'home', saved)).toBe(true);
    expect(copyIsCurrent(snapshot, 'home', [work, { ...home, landmark: 'Opposite Iscon Mall' }])).toBe(false);
    expect(copyIsCurrent(snapshot, 'home', [work])).toBe(false);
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
