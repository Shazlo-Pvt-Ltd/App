import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import type { ColorScheme } from '../../../ui';
import { ADDRESS_DELETE, ADDRESS_UPDATE, ADDRESSES } from '../api/addresses';
import { AddressListScreen } from '../screens/AddressListScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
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

const handlers = { onBack: jest.fn(), onAdd: jest.fn(), onEdit: jest.fn() };
const onPick = jest.fn();
const screenUi = (mocks: MockedResponse[] | HeldAnswers, pick?: { selectedId: string | null }) => (
  <MockedProvider {...answersFrom(mocks)} cache={createCache()}>
    <AddressListScreen {...handlers} pick={pick ? { ...pick, onPick } : undefined} />
  </MockedProvider>
);
/** Without a scheme it draws outside any theme provider (light), as before the themes. */
const open = (mocks: MockedResponse[] | HeldAnswers, pick?: { selectedId: string | null }, scheme?: ColorScheme) =>
  scheme ? renderInScheme(screenUi(mocks, pick), scheme) : render(screenUi(mocks, pick));

const ringed = { borderWidth: 2, borderColor: lightColors.brand };
const plain = { borderWidth: 1, borderColor: lightColors.border };

/** Presses a button of the native confirmation the screen opened. */
async function answerAlert(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  await act(async () => {
    buttons.find((button) => button.text === text)?.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

describe('Addresses', () => {
  it('lists the addresses, the default first with its label and pill, each read as designed', async () => {
    const answers = heldAnswers([list([home, work])]);
    await open(answers);
    expect(screen.getByTestId('addresses-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('Riya Shah')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Addresses' })).toBeTruthy();
    expect(screen.getByText('Home')).toBeTruthy();
    expect(screen.getByText('Work')).toBeTruthy();
    expect(screen.getAllByText('Default')).toHaveLength(1);
    expect(screen.getByText(/12 Satellite Road, near Iscon Mall/)).toBeTruthy();
    expect(screen.getAllByText('+91 98765 43210')).toHaveLength(2);
    expect(screen.getByText('We deliver across Ahmedabad. We check your pincode when you save.')).toBeTruthy();
    // Only the other address offers Make default.
    expect(screen.getAllByText('Make default')).toHaveLength(1);
    // The default is ringed 2 in navy, the other has the 1 line; neither is a choice here.
    expect(screen.getByTestId('address-12')).toHaveStyle(ringed);
    expect(screen.getByTestId('address-4')).toHaveStyle(plain);
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.getByText('Default')).toHaveStyle({ fontSize: 13, color: lightColors.textBrand });
    expect(screen.getByText('Home')).toHaveStyle({ fontSize: 12, color: lightColors.textTertiary });
    expect(screen.getByText('Make default')).toHaveStyle({ fontSize: 15, textDecorationLine: 'underline' });
  });

  it('opens an address to edit it, adds a new one, and goes back', async () => {
    await open([list([home, work])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit the address for Riya at work' }));
    expect(handlers.onEdit).toHaveBeenCalledWith('4');
    await fireEvent.press(screen.getByRole('button', { name: 'Add a new address' }));
    expect(handlers.onAdd).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('asks before deleting, and keeps the address when the person says Keep', async () => {
    await open([list([home, work])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete the address for Riya at work' }));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Delete this address?',
      'The address for Riya at work is removed from your account.',
      expect.any(Array),
    );
    await answerAlert('Keep');
    expect(screen.getByText('Riya at work')).toBeTruthy();
  });

  it("deletes once confirmed, then shows Core's list again", async () => {
    await open([
      list([home, work]),
      { request: { query: ADDRESS_DELETE, variables: { id: '4' } }, result: { data: { addressDelete: true } } },
      list([home]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete the address for Riya at work' }));
    await answerAlert('Delete');
    expect(await screen.findByText('Address deleted')).toBeTruthy();
    expect(screen.queryByText('Riya at work')).toBeNull();
  });

  it("makes another address the default with all its details, and shows Core's new default", async () => {
    const { __typename: _type, isDefault: _default, ...details } = work;
    await open([
      list([home, work]),
      {
        request: { query: ADDRESS_UPDATE, variables: { input: { ...details, isDefault: true } } },
        result: { data: { addressSave: { ...work, isDefault: true } } },
      },
      list([
        { ...work, isDefault: true },
        { ...home, isDefault: false },
      ]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Make the address for Riya at work the default' }));
    expect(await screen.findByText('Default address changed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make the address for Riya Shah the default' })).toBeTruthy();
  });

  it('says why when Core refuses a change, and keeps the list', async () => {
    await open([
      list([home, work]),
      { request: { query: ADDRESS_DELETE, variables: { id: '4' } }, error: new Error('offline') },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete the address for Riya at work' }));
    await answerAlert('Delete');
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    expect(screen.getByText('Riya at work')).toBeTruthy();
  });

  it('invites to add one when there are none', async () => {
    await open([list([])]);
    expect(await screen.findByText('No saved addresses yet')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Add a new address' }));
    expect(handlers.onAdd).toHaveBeenCalled();
  });

  it('says so instead of adding an eleventh address', async () => {
    await open([list(Array.from({ length: 10 }, (_, i) => address(String(i + 1), { isDefault: i === 0 })))]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a new address' }));
    expect(handlers.onAdd).not.toHaveBeenCalled();
    expect(screen.getByText('You can save up to 10 addresses. Delete one to add another.')).toBeTruthy();
  });

  it('offers to try again when the list cannot load', async () => {
    await open([{ request: { query: ADDRESSES }, error: new Error('down') }, list([home])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Riya Shah')).toBeTruthy();
  });
});

describe('Addresses, picking where to deliver (from Change on Review your order)', () => {
  it('lists the saved addresses with the one on review chosen and ringed, and delivers to the one tapped', async () => {
    await open([list([home, work])], { selectedId: '4' });
    const chosen = await screen.findByRole('radio', {
      name: 'Deliver to Riya at work, 4 Satellite Road, near Iscon Mall',
    });
    expect(chosen.props.accessibilityState).toMatchObject({ checked: true });
    const other = screen.getByRole('radio', { name: 'Deliver to Riya Shah, 12 Satellite Road, near Iscon Mall' });
    expect(other.props.accessibilityState).toMatchObject({ checked: false });
    // The ring follows the choice, not the default; the default keeps its pill.
    expect(screen.getByTestId('address-4')).toHaveStyle(ringed);
    expect(screen.getByTestId('address-12')).toHaveStyle(plain);
    expect(screen.getByText('Default')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Addresses' })).toBeTruthy();

    await fireEvent.press(other);
    expect(onPick).toHaveBeenCalledWith('12');
    expect(handlers.onEdit).not.toHaveBeenCalled();
  });

  it('chooses the default first when nothing is on review, or the one on review is no longer saved', async () => {
    await open([list([home, work])], { selectedId: null });
    const fallback = await screen.findByRole('radio', {
      name: 'Deliver to Riya Shah, 12 Satellite Road, near Iscon Mall',
    });
    expect(fallback.props.accessibilityState).toMatchObject({ checked: true });
    expect(screen.getByTestId('address-12')).toHaveStyle(ringed);
  });

  it('picks the default when the address on review was deleted', async () => {
    await open([list([home, work])], { selectedId: 'gone' });
    const fallback = await screen.findByRole('radio', {
      name: 'Deliver to Riya Shah, 12 Satellite Road, near Iscon Mall',
    });
    expect(fallback.props.accessibilityState).toMatchObject({ checked: true });
  });

  it('keeps Edit, Delete and Make default, and goes back', async () => {
    await open([list([home, work])], { selectedId: '12' });
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit the address for Riya at work' }));
    expect(handlers.onEdit).toHaveBeenCalledWith('4');
    expect(onPick).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Delete the address for Riya at work' }));
    expect(Alert.alert).toHaveBeenCalledWith('Delete this address?', expect.any(String), expect.any(Array));
    expect(screen.getByRole('button', { name: 'Make the address for Riya at work the default' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('offers to add an address when none is saved', async () => {
    await open([list([])], { selectedId: null });
    expect(await screen.findByText('No saved addresses yet')).toBeTruthy();
    expect(screen.queryByRole('radio')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Add a new address' }));
    expect(handlers.onAdd).toHaveBeenCalled();
  });

  it('says so instead of adding an eleventh address', async () => {
    await open([list(Array.from({ length: 10 }, (_, i) => address(String(i), { isDefault: i === 0 })))], {
      selectedId: '0',
    });
    await screen.findByRole('radio', { name: 'Deliver to Riya Shah, 0 Satellite Road, near Iscon Mall' });
    await fireEvent.press(screen.getByRole('button', { name: 'Add a new address' }));
    expect(handlers.onAdd).not.toHaveBeenCalled();
    expect(screen.getByText('You can save up to 10 addresses. Delete one to add another.')).toBeTruthy();
  });
});

describe('Addresses in dark (S-32)', () => {
  const tenAddresses = () => list(Array.from({ length: 10 }, (_, i) => address(String(i + 1), { isDefault: i === 0 })));

  /**
   * Draws the list in light, then in dark, each waited on until `ready` resolves; returns the dark tree
   * and what did not change. The list arrives after the first render, so findUnchangedColours (which
   * captures at once) would only see the placeholder.
   */
  async function sweeps(
    mocks: () => MockedResponse[],
    pick: { selectedId: string | null } | undefined,
    ready: () => Promise<unknown>,
  ) {
    await open(mocks(), pick, 'light');
    await ready();
    const light = screen.toJSON() as HostTree;
    await screen.unmount();
    await open(mocks(), pick, 'dark');
    await ready();
    const dark = screen.toJSON() as HostTree;
    return { dark, unchanged: diffColours(light, dark) };
  }

  it('draws #1A1512 cards with a #2E2622 line on ink, the default ringed amber with a #241D19 pill', async () => {
    await open([list([home, work])], undefined, 'dark');
    expect(await screen.findByText('Riya Shah')).toHaveStyle({ color: '#FFFCE3' });
    expect(styleOf(screen.toJSON() as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByTestId('address-12')).toHaveStyle({
      backgroundColor: '#1A1512',
      borderWidth: 2,
      borderColor: '#FAB62A',
    });
    expect(screen.getByTestId('address-4')).toHaveStyle({
      backgroundColor: '#1A1512',
      borderWidth: 1,
      borderColor: '#2E2622',
    });
    const pill = screen.getByText('Default');
    expect(pill).toHaveStyle({ color: '#FFFCE3' });
    expect(pill.parent).toHaveStyle({ backgroundColor: '#241D19' });
    expect(screen.getByText('Home')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText(/12 Satellite Road, near Iscon Mall/)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Make default')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('button', { name: 'Add a new address' })).toHaveStyle({ backgroundColor: '#FAB62A' });
  });

  it('rings the picked card amber in pick mode', async () => {
    await open([list([home, work])], { selectedId: '4' }, 'dark');
    await screen.findByRole('radio', { name: 'Deliver to Riya at work, 4 Satellite Road, near Iscon Mall' });
    expect(screen.getByTestId('address-4')).toHaveStyle({ borderWidth: 2, borderColor: '#FAB62A' });
    expect(screen.getByTestId('address-12')).toHaveStyle({ borderWidth: 1, borderColor: '#2E2622' });
  });

  it('draws the toast with paper text', async () => {
    await open([tenAddresses()], undefined, 'dark');
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a new address' }));
    const toast = screen.getByText('You can save up to 10 addresses. Delete one to add another.');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(toast.parent).toHaveStyle({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });
  });

  it('keeps the light toast text white', async () => {
    await open([tenAddresses()]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add a new address' }));
    expect(screen.getByText('You can save up to 10 addresses. Delete one to add another.')).toHaveStyle({
      color: lightColors.toastText,
    });
  });

  it('leaves no light colour on the list', async () => {
    const { dark, unchanged } = await sweeps(
      () => [list([home, work])],
      undefined,
      () => screen.findByText('Riya Shah'),
    );
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('leaves no light colour in pick mode', async () => {
    const { dark, unchanged } = await sweeps(
      () => [list([home, work])],
      { selectedId: '4' },
      () => screen.findByText('Riya at work'),
    );
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('leaves no light colour with the toast showing', async () => {
    const { dark, unchanged } = await sweeps(
      () => [tenAddresses()],
      undefined,
      async () => {
        await fireEvent.press(await screen.findByRole('button', { name: 'Add a new address' }));
      },
    );
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('leaves no light colour on the empty and the failed states', async () => {
    const empty = await sweeps(
      () => [list([])],
      undefined,
      () => screen.findByText('No saved addresses yet'),
    );
    expect(findLightOnlyColours(empty.dark)).toEqual([]);
    expect(empty.unchanged).toEqual([]);
    const failed = await sweeps(
      () => [{ request: { query: ADDRESSES }, error: new Error('down') }],
      undefined,
      () => screen.findByRole('button', { name: 'Try again' }),
    );
    expect(findLightOnlyColours(failed.dark)).toEqual([]);
    expect(failed.unchanged).toEqual([]);
  });

  it('leaves no light colour on the loading placeholder', async () => {
    // Drawn at once, before the list arrives: the one state findUnchangedColours can capture.
    expect(await findUnchangedColours(screenUi(heldAnswers([list([home])])))).toEqual([]);
    const result = await renderInScheme(screenUi(heldAnswers([list([home])])), 'dark');
    expect(screen.getByTestId('addresses-loading')).toHaveStyle({ backgroundColor: '#241D19' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });
});
