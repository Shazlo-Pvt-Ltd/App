import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import {
  diffColours,
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import type { ColorScheme } from '../../../ui';
import { ADDRESS_CREATE, ADDRESS_UPDATE, ADDRESSES, SERVICEABILITY } from '../api/addresses';
import { AddressEditScreen } from '../screens/AddressEditScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';

beforeAll(() => {
  initI18n();
});

function address(id: string, overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Address',
    id,
    recipientName: 'Riya Shah',
    phone: '+919876543210',
    line1: `${id} Satellite Road`,
    line2: null,
    landmark: 'near Iscon Mall',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pincode: '380015',
    isDefault: false,
    label: 'OTHER',
    ...overrides,
  };
}

const home = address('12', { isDefault: true, label: 'HOME' });
const work = address('4', { label: 'WORK', recipientName: 'Riya at work' });

const list = (addresses: object[]): MockedResponse => ({
  request: { query: ADDRESSES },
  result: { data: { addresses } },
});
const delivers = (pincode: string, answer: boolean): MockedResponse => ({
  request: { query: SERVICEABILITY, variables: { pincode } },
  result: { data: { serviceability: answer } },
});

/** What the new-address test types, as Core should receive it. */
const created = {
  recipientName: 'Meera Patel',
  phone: '+919812345678',
  line1: '7 Shanti Kunj, Bodakdev',
  line2: null,
  landmark: null,
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: '380054',
  label: 'WORK',
  isDefault: true,
};
const create = (result: MockedResponse['result'] | undefined, error?: Error): MockedResponse => ({
  request: { query: ADDRESS_CREATE, variables: { input: created } },
  ...(error ? { error } : { result }),
});
const refused = (code: string, extra: Record<string, unknown> = {}) => ({
  errors: [{ message: 'refused', extensions: { code, extra: { code, ...extra } } }],
});

const handlers = { onBack: jest.fn(), onSaved: jest.fn() };
const screenUi = (addressId: string | null, mocks: MockedResponse[] | HeldAnswers) => (
  <MockedProvider {...answersFrom(mocks)} cache={createCache()}>
    <AddressEditScreen addressId={addressId} {...handlers} />
  </MockedProvider>
);
/** Without a scheme it draws outside any theme provider (light), as before the themes. */
const open = (addressId: string | null, mocks: MockedResponse[], scheme?: ColorScheme) =>
  scheme ? renderInScheme(screenUi(addressId, mocks), scheme) : render(screenUi(addressId, mocks));

async function type(label: string, text: string) {
  await fireEvent.changeText(screen.getByLabelText(label), text);
}

async function fillNewAddress() {
  await type('Full name', 'Meera Patel');
  await type('Phone', '98123 45678');
  await type('Pincode', '380054');
  await type('Flat, house and street', '7 Shanti Kunj, Bodakdev');
  await fireEvent.press(screen.getByRole('radio', { name: 'Work' }));
  await fireEvent.press(screen.getByRole('checkbox', { name: 'Use as my default address' }));
}

/** The header shows at once; the fields once the addresses are in. */
const formReady = () => screen.findByLabelText('Full name');

const save = () => fireEvent.press(screen.getByRole('button', { name: 'Save address' }));

beforeEach(() => {
  jest.clearAllMocks();
});

describe('New address', () => {
  it('starts in Ahmedabad, checks the pincode with Core, and saves a new address as AddressCreate', async () => {
    await open(null, [
      list([home]),
      delivers('380054', true),
      create({ data: { addressSave: address('9', { ...created, id: '9' }) } }),
      list([home, address('9')]),
    ]);
    expect(await screen.findByRole('header', { name: 'New address' })).toBeTruthy();
    await formReady();
    expect(screen.getByLabelText('City').props.value).toBe('Ahmedabad');
    expect(screen.getByLabelText('State').props.value).toBe('Gujarat');
    expect(screen.getByRole('radio', { name: 'Other' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole('checkbox', { name: 'Use as my default address' }).props.accessibilityState).toMatchObject({
      checked: false,
      disabled: false,
    });

    await fillNewAddress();
    expect(await screen.findByText('We deliver here')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Work' }).props.accessibilityState).toMatchObject({ checked: true });

    await save();
    await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledTimes(1));
  });

  it('sets the label with the Save as chips, ticks the default box, and says we deliver in navy', async () => {
    await open(null, [list([home]), delivers('380054', true)]);
    await formReady();
    const other = screen.getByRole('radio', { name: 'Other' });
    expect(other).toHaveStyle({ backgroundColor: lightColors.brandSoft, borderColor: lightColors.brand });
    await fireEvent.press(screen.getByRole('radio', { name: 'Home' }));
    expect(screen.getByRole('radio', { name: 'Home' }).props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByRole('radio', { name: 'Other' }).props.accessibilityState).toMatchObject({ checked: false });
    expect(screen.getByRole('radio', { name: 'Other' })).toHaveStyle({ backgroundColor: lightColors.card });

    const box = screen.getByRole('checkbox', { name: 'Use as my default address' });
    await fireEvent.press(box);
    expect(box.props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByText('Use as my default address')).toHaveStyle({ fontSize: 15 });

    await type('Pincode', '380054');
    expect(await screen.findByText('We deliver here')).toHaveStyle({ fontSize: 14, color: lightColors.textBrand });
    expect(screen.getByTestId('delivery-line')).toHaveStyle({ marginTop: 8 });
  });

  it('says when we do not deliver to the pincode, and does not ask about an incomplete one', async () => {
    const incomplete = jest.fn(() => ({ data: { serviceability: true } }));
    await open(null, [
      list([home]),
      { request: { query: SERVICEABILITY, variables: { pincode: '38000' } }, result: incomplete },
      delivers('380001', false),
    ]);
    await formReady();
    await type('Pincode', '38000');
    expect(screen.queryByText('Checking the pincode…')).toBeNull();
    await type('Pincode', '380001');
    expect(await screen.findByText("We don't deliver to this pincode yet.")).toBeTruthy();
    expect(incomplete).not.toHaveBeenCalled();
  });

  it('marks every problem at once without sending anything, and clears each as it is fixed', async () => {
    await open(null, [list([home])]);
    await formReady();
    await type('Phone', '12345');
    await save();

    expect(screen.getByText('Some details need a look.')).toBeTruthy();
    expect(screen.getAllByText('Fill this in.')).toHaveLength(3); // name, pincode, street
    expect(screen.getByText('Enter a 10-digit mobile number.')).toBeTruthy();

    await type('Phone', '98123 45678');
    expect(screen.queryByText('Enter a 10-digit mobile number.')).toBeNull();
    await type('Pincode', '080054');
    expect(screen.getByText('Enter a 6-digit pincode.')).toBeTruthy();
    expect(handlers.onSaved).not.toHaveBeenCalled();
  });

  it('ticks and locks the default box for a first address', async () => {
    await open(null, [list([])]);
    const box = await screen.findByRole('checkbox', { name: 'Use as my default address' });
    expect(box.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
    expect(screen.getByText('Your first address is your default.')).toBeTruthy();
  });

  it('marks the fields Core refused', async () => {
    await open(null, [
      list([home]),
      delivers('380054', true),
      create(refused('validation_error', { fields: { line1: 'Use at most 200 characters' } })),
    ]);
    await formReady();
    await fillNewAddress();
    await save();
    expect(await screen.findByText('Check this and try again.')).toBeTruthy();
    expect(screen.getByText('Some details need a look.')).toBeTruthy();
    // Changing the field clears Core's mark on it.
    await type('Flat, house and street', '7 Shanti Kunj');
    expect(screen.queryByText('Check this and try again.')).toBeNull();
    expect(handlers.onSaved).not.toHaveBeenCalled();
  });

  it('says when Core refuses an eleventh address', async () => {
    await open(null, [list([home]), delivers('380054', true), create(refused('address_limit_reached'))]);
    await formReady();
    await fillNewAddress();
    await save();
    expect(await screen.findByText('You can save up to 10 addresses. Delete one to add another.')).toBeTruthy();
  });

  it('does not claim a lost new address failed: it may have been saved', async () => {
    await open(null, [list([home]), delivers('380054', true), create(undefined, new Error('Network request failed'))]);
    await formReady();
    await fillNewAddress();
    await save();
    expect(
      await screen.findByText('We could not tell if the address was saved. Check your addresses before you try again.'),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save address' })).toBeEnabled();
    expect(handlers.onSaved).not.toHaveBeenCalled();
  });
});

describe('Edit address', () => {
  it('opens the chosen address filled in and saves the change as AddressUpdate', async () => {
    const changed = {
      id: '4',
      recipientName: 'Riya at work',
      phone: '+919876543210',
      line1: '5th floor, Titanium City Centre',
      line2: null,
      landmark: 'near Iscon Mall',
      city: 'Ahmedabad',
      state: 'Gujarat',
      pincode: '380015',
      label: 'WORK',
      isDefault: null,
    };
    await open('4', [
      list([home, work]),
      delivers('380015', true),
      {
        request: { query: ADDRESS_UPDATE, variables: { input: changed } },
        result: { data: { addressSave: { ...work, line1: changed.line1 } } },
      },
      list([home, { ...work, line1: changed.line1 }]),
    ]);
    expect(await screen.findByRole('header', { name: 'Edit address' })).toBeTruthy();
    await formReady();
    expect(screen.getByLabelText('Full name').props.value).toBe('Riya at work');
    expect(screen.getByLabelText('Phone').props.value).toBe('98765 43210');
    expect(screen.getByRole('radio', { name: 'Work' }).props.accessibilityState).toMatchObject({ checked: true });

    await type('Flat, house and street', changed.line1);
    await save();
    await waitFor(() => expect(handlers.onSaved).toHaveBeenCalledTimes(1));
  });

  it('keeps the default ticked on the default address, so it is never left without one', async () => {
    await open('12', [list([home, work]), delivers('380015', true)]);
    const box = await screen.findByRole('checkbox', { name: 'Use as my default address' });
    expect(box.props.accessibilityState).toMatchObject({ checked: true, disabled: true });
    expect(screen.getByText('This is your default. To change it, make another address the default.')).toBeTruthy();
  });

  it('says so when the address is no longer saved, and goes back', async () => {
    await open('gone', [list([home])]);
    expect(await screen.findByText('This address is no longer saved.')).toBeTruthy();
    await fireEvent.press(screen.getAllByRole('button', { name: 'Back to addresses' }).at(-1)!);
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
  });
});

describe('New address and Edit address in dark (S-33)', () => {
  /** The first child element of a node. */
  function firstChild(node: { children: (unknown | string)[] } | null | undefined) {
    const child = node?.children[0];
    if (child === undefined || typeof child === 'string') throw new Error('no child');
    return child as ReturnType<typeof screen.getByRole>;
  }

  /**
   * Draws the form in light, then in dark, each waited on until `ready` resolves; returns the dark tree
   * and what did not change. The form shows once the addresses arrive, after the first render, so
   * findUnchangedColours (which captures at once) would only see the placeholder.
   */
  async function sweeps(addressId: string | null, mocks: () => MockedResponse[], ready: () => Promise<unknown>) {
    await open(addressId, mocks(), 'light');
    await ready();
    const light = screen.toJSON() as HostTree;
    await screen.unmount();
    await open(addressId, mocks(), 'dark');
    await ready();
    const dark = screen.toJSON() as HostTree;
    return { dark, unchanged: diffColours(light, dark) };
  }

  it('draws #1A1512 fields with a #4A3F37 line, the picked chip #241D19 ringed amber, and paper text', async () => {
    await open(null, [list([home]), delivers('380054', true)], 'dark');
    await formReady();
    expect(styleOf(screen.toJSON() as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByRole('header', { name: 'New address' })).toHaveStyle({ color: '#FFFCE3' });
    const name = screen.getByLabelText('Full name');
    expect(name).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37', color: '#FFFCE3' });
    expect(name.props.cursorColor).toBe('#FFFCE3');
    expect(screen.getByText('Full name')).toHaveStyle({ color: '#FFFCE3' });

    const other = screen.getByRole('radio', { name: 'Other' });
    expect(other).toHaveStyle({ backgroundColor: '#241D19', borderColor: '#FAB62A' });
    expect(screen.getByText('Other')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('radio', { name: 'Home' })).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(firstChild(screen.getByRole('checkbox', { name: 'Use as my default address' }))).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(screen.getByText('Use as my default address')).toHaveStyle({ color: '#FFFCE3' });

    await type('Pincode', '380054');
    expect(await screen.findByText('We deliver here')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('button', { name: 'Save address' })).toHaveStyle({ backgroundColor: '#FAB62A' });
  });

  it('draws the field messages in rust, and leaves no light colour on them', async () => {
    const ready = async () => {
      await formReady();
      await type('Phone', '12345');
      await save();
    };
    const { dark, unchanged } = await sweeps(null, () => [list([home])], ready);
    expect(screen.getByText('Some details need a look.')).toHaveStyle({ color: '#FFB08A' });
    expect(screen.getByText('Enter a 10-digit mobile number.')).toHaveStyle({ color: '#FFB08A' });
    expect(screen.getByLabelText('Phone')).toHaveStyle({ borderColor: '#E8875A' });
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('leaves no light colour on a new address', async () => {
    const ready = async () => {
      await formReady();
      await type('Pincode', '380054');
      await screen.findByText('We deliver here');
    };
    const { dark, unchanged } = await sweeps(null, () => [list([home]), delivers('380054', true)], ready);
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('leaves no light colour on the default address, its box ticked and locked', async () => {
    const { dark, unchanged } = await sweeps(
      '12',
      () => [list([home, work]), delivers('380015', true)],
      () => screen.findByText('We deliver here'),
    );
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
    expect(firstChild(screen.getByRole('checkbox', { name: 'Use as my default address' }))).toHaveStyle({
      backgroundColor: '#FAB62A',
    });
  });

  it('leaves no light colour when the address is no longer saved', async () => {
    const { dark, unchanged } = await sweeps(
      'gone',
      () => [list([home])],
      () => screen.findByText('This address is no longer saved.'),
    );
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('leaves no light colour on the loading placeholder', async () => {
    // The addresses never arrive: every look at the screen here is at the placeholder, the one state
    // findUnchangedColours can capture.
    const loading = () => screenUi(null, heldAnswers([list([home])]));
    expect(await findUnchangedColours(loading())).toEqual([]);
    const result = await renderInScheme(loading(), 'dark');
    expect(screen.getByTestId('address-loading')).toHaveStyle({ backgroundColor: '#241D19' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('keeps the light cursor native', async () => {
    await open(null, [list([home])]);
    await formReady();
    expect(screen.getByLabelText('Full name').props.cursorColor).toBeUndefined();
    expect(screen.getByLabelText('Full name')).toHaveStyle({ backgroundColor: lightColors.card });
  });
});
