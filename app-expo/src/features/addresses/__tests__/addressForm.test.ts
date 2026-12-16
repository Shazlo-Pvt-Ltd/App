import {
  checkDraft,
  draftFrom,
  isPincode,
  newDraft,
  phoneForInput,
  phoneToE164,
  problemsFromCore,
  toInput,
  type AddressDraft,
} from '../domain/addressForm';

const filled: AddressDraft = {
  ...newDraft(false),
  recipientName: ' Riya Shah ',
  phone: '98765 43210',
  pincode: '380054',
  line1: '7 Shanti Kunj, Bodakdev',
};

describe('the phone', () => {
  it.each([
    ['98765 43210', '+919876543210'],
    ['9876543210', '+919876543210'],
    ['09876543210', '+919876543210'],
    ['+91 98765-43210', '+919876543210'],
    ['+14155550123', '+14155550123'],
  ])('reads %s as %s, as Core keeps it', (typed, e164) => {
    expect(phoneToE164(typed)).toBe(e164);
  });

  it.each(['98765 4321', '12345', 'call me', '+0123456789'])('refuses %s', (typed) => {
    expect(phoneToE164(typed)).toBeNull();
  });

  it('shows an Indian number as its 10 digits, any other as it is', () => {
    expect(phoneForInput('+919876543210')).toBe('98765 43210');
    expect(phoneForInput('+14155550123')).toBe('+14155550123');
  });
});

describe('the pincode', () => {
  it('is six digits that do not start with 0, as in Core', () => {
    expect(isPincode('380054')).toBe(true);
    expect(isPincode('080054')).toBe(false);
    expect(isPincode('38005')).toBe(false);
    expect(isPincode('3800541')).toBe(false);
  });
});

describe('checking the form', () => {
  it('marks every required field at once, and leaves the optional ones and the filled city alone', () => {
    expect(checkDraft(newDraft(false))).toEqual({
      recipientName: { kind: 'required' },
      phone: { kind: 'required' },
      pincode: { kind: 'required' },
      line1: { kind: 'required' },
    });
  });

  it('treats spaces as empty, and holds each field to Core’s length', () => {
    const problems = checkDraft({ ...filled, city: '   ', landmark: 'x'.repeat(121), line2: 'x'.repeat(200) });
    expect(problems).toEqual({ city: { kind: 'required' }, landmark: { kind: 'tooLong', max: 120 } });
  });

  it('marks a phone or pincode that is not one', () => {
    expect(checkDraft({ ...filled, phone: '12345', pincode: '080054' })).toEqual({
      phone: { kind: 'phone' },
      pincode: { kind: 'pincode' },
    });
  });

  it('passes a filled form', () => {
    expect(checkDraft(filled)).toEqual({});
  });
});

describe('what is sent', () => {
  it('trims, sends the phone as E.164 and leaves empty optional fields out', () => {
    expect(toInput(filled, null)).toEqual({
      id: null,
      recipientName: 'Riya Shah',
      phone: '+919876543210',
      line1: '7 Shanti Kunj, Bodakdev',
      line2: null,
      landmark: null,
      city: 'Ahmedabad',
      state: 'Gujarat',
      pincode: '380054',
      label: 'OTHER',
      isDefault: null,
    });
  });

  it('asks for the default only to make one, never to unset it (Core would leave none)', () => {
    expect(toInput({ ...filled, isDefault: true }, 'a1').isDefault).toBe(true);
    expect(toInput({ ...filled, isDefault: false }, 'a1').isDefault).toBeNull();
    expect(toInput(filled, 'a1').id).toBe('a1');
  });
});

describe('starting the form', () => {
  it('starts a new address in Ahmedabad, labelled Other, the default only when it is the first', () => {
    expect(newDraft(true)).toMatchObject({ city: 'Ahmedabad', state: 'Gujarat', label: 'OTHER', isDefault: true });
    expect(newDraft(false).isDefault).toBe(false);
  });

  it('fills the form from a saved address', () => {
    expect(
      draftFrom({
        recipientName: 'Riya Shah',
        phone: '+919876543210',
        line1: '7 Shanti Kunj',
        line2: null,
        landmark: 'Opp. Judges Bungalow',
        city: 'Ahmedabad',
        state: 'Gujarat',
        pincode: '380054',
        isDefault: true,
        label: 'HOME',
      }),
    ).toEqual({
      recipientName: 'Riya Shah',
      phone: '98765 43210',
      pincode: '380054',
      line1: '7 Shanti Kunj',
      line2: '',
      landmark: 'Opp. Judges Bungalow',
      city: 'Ahmedabad',
      state: 'Gujarat',
      label: 'HOME',
      isDefault: true,
    });
  });
});

describe('Core refusing fields', () => {
  it('marks the fields Core named, in its own names, and ignores the rest', () => {
    expect(
      problemsFromCore({ recipient_name: 'This field is required', pincode: 'Enter a 6 digit pincode', x: 'y' }),
    ).toEqual({
      recipientName: { kind: 'refused' },
      pincode: { kind: 'refused' },
    });
    expect(problemsFromCore(undefined)).toEqual({});
  });
});
