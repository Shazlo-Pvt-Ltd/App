/**
 * The address form's rules, the same as Core's (shazlo/users/services.py, _clean_address), so a
 * mistake is shown under its field before anything is sent. Pure.
 */

/** Core's AddressLabel. */
export type AddressLabel = 'HOME' | 'WORK' | 'OTHER';

export const ADDRESS_LABELS: readonly AddressLabel[] = ['HOME', 'WORK', 'OTHER'];

/** What the form holds while someone types. The phone is as typed ("98765 43210"). */
export interface AddressDraft {
  recipientName: string;
  phone: string;
  pincode: string;
  line1: string;
  line2: string;
  landmark: string;
  city: string;
  state: string;
  label: AddressLabel;
  isDefault: boolean;
}

export type DraftField = 'recipientName' | 'phone' | 'pincode' | 'line1' | 'line2' | 'landmark' | 'city' | 'state';

export type FieldProblem =
  | { kind: 'required' }
  | { kind: 'tooLong'; max: number }
  | { kind: 'phone' }
  | { kind: 'pincode' }
  /** Core refused the field for a reason the app did not foresee. */
  | { kind: 'refused' };

export type FieldProblems = Partial<Record<DraftField, FieldProblem>>;

/** Core's lengths (the Address model) and which text fields must be filled. */
const TEXT_FIELDS: readonly { field: DraftField; max: number; required: boolean }[] = [
  { field: 'recipientName', max: 120, required: true },
  { field: 'line1', max: 200, required: true },
  { field: 'line2', max: 200, required: false },
  { field: 'landmark', max: 120, required: false },
  { field: 'city', max: 80, required: true },
  { field: 'state', max: 80, required: true },
];

/** Core's PINCODE_REGEX: six digits, never starting with 0. */
const PINCODE = /^[1-9][0-9]{5}$/;
/** Core's PHONE_E164_REGEX. */
const E164 = /^\+[1-9][0-9]{7,14}$/;
const INDIA = '+91';
const LOCAL_DIGITS = 10;

/** We serve Ahmedabad only, so a new address starts with its city and state filled in. */
export function newDraft(firstAddress: boolean): AddressDraft {
  return {
    recipientName: '',
    phone: '',
    pincode: '',
    line1: '',
    line2: '',
    landmark: '',
    city: 'Ahmedabad',
    state: 'Gujarat',
    label: 'OTHER',
    isDefault: firstAddress,
  };
}

export interface SavedAddress {
  recipientName: string;
  phone: string;
  line1: string;
  line2?: string | null;
  landmark?: string | null;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
  label: AddressLabel;
}

export function draftFrom(address: SavedAddress): AddressDraft {
  return {
    recipientName: address.recipientName,
    phone: phoneForInput(address.phone),
    pincode: address.pincode,
    line1: address.line1,
    line2: address.line2 ?? '',
    landmark: address.landmark ?? '',
    city: address.city,
    state: address.state,
    label: address.label,
    isDefault: address.isDefault,
  };
}

/** An Indian number is shown as its 10 digits ("98765 43210"); any other as Core keeps it. */
export function phoneForInput(e164: string): string {
  const local = e164.startsWith(INDIA) ? e164.slice(INDIA.length) : '';
  return local.length === LOCAL_DIGITS ? `${local.slice(0, 5)} ${local.slice(5)}` : e164;
}

/**
 * The phone as Core stores it (E.164), or null if it is not a number. Takes the 10 digits, with or
 * without a leading 0 or +91, or any full international number starting with +.
 */
export function phoneToE164(input: string): string | null {
  const compact = input.replace(/[\s-]/g, '');
  const local = /^(?:\+91|0)?([0-9]{10})$/.exec(compact)?.[1];
  if (local) return `${INDIA}${local}`;
  return E164.test(compact) ? compact : null;
}

export function isPincode(value: string): boolean {
  return PINCODE.test(value.trim());
}

/** Every problem at once, so each field can be marked. Empty when the draft can be sent. */
export function checkDraft(draft: AddressDraft): FieldProblems {
  const problems: FieldProblems = {};
  for (const { field, max, required } of TEXT_FIELDS) {
    const value = draft[field].trim();
    if (required && !value) problems[field] = { kind: 'required' };
    else if (value.length > max) problems[field] = { kind: 'tooLong', max };
  }
  if (!draft.phone.trim()) problems.phone = { kind: 'required' };
  else if (!phoneToE164(draft.phone)) problems.phone = { kind: 'phone' };
  if (!draft.pincode.trim()) problems.pincode = { kind: 'required' };
  else if (!isPincode(draft.pincode)) problems.pincode = { kind: 'pincode' };
  return problems;
}

/** Core's AddressInput, as this form fills it. */
export interface AddressFields {
  id: string | null;
  recipientName: string;
  phone: string;
  line1: string;
  line2: string | null;
  landmark: string | null;
  city: string;
  state: string;
  pincode: string;
  label: AddressLabel;
  isDefault: true | null;
}

/**
 * What is sent to Core. `isDefault` is sent only to make the address the default, never as false:
 * Core would then clear the flag on the default itself and leave no default at all.
 */
export function toInput(draft: AddressDraft, id: string | null): AddressFields {
  const optional = (value: string) => value.trim() || null;
  return {
    id,
    recipientName: draft.recipientName.trim(),
    phone: phoneToE164(draft.phone) ?? draft.phone.trim(),
    line1: draft.line1.trim(),
    line2: optional(draft.line2),
    landmark: optional(draft.landmark),
    city: draft.city.trim(),
    state: draft.state.trim(),
    pincode: draft.pincode.trim(),
    label: draft.label,
    isDefault: draft.isDefault ? true : null,
  };
}

/** Core's validation_error names its fields as the database does. */
const CORE_FIELDS: Readonly<Record<string, DraftField>> = {
  recipient_name: 'recipientName',
  phone: 'phone',
  pincode: 'pincode',
  line1: 'line1',
  line2: 'line2',
  landmark: 'landmark',
  city: 'city',
  state: 'state',
};

/** The fields Core refused, from its validation_error's `fields`. */
export function problemsFromCore(fields: unknown): FieldProblems {
  const problems: FieldProblems = {};
  if (!fields || typeof fields !== 'object') return problems;
  for (const name of Object.keys(fields)) {
    const field = CORE_FIELDS[name];
    if (field) problems[field] = { kind: 'refused' };
  }
  return problems;
}
