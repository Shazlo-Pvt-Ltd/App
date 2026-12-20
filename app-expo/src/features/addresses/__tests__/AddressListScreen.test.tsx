import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { ADDRESS_DELETE, ADDRESS_UPDATE, ADDRESSES } from '../api/addresses';
import { AddressListScreen } from '../screens/AddressListScreen';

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
const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <AddressListScreen {...handlers} />
    </MockedProvider>,
  );

/** Presses a button of the native confirmation the screen opened. */
function answerAlert(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  buttons.find((button) => button.text === text)?.onPress?.();
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

describe('Addresses', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(list([home, work]))]);
    expect(screen.getByTestId('addresses-loading')).toBeTruthy();
  });

  it('lists the addresses, the default first with its label and pill, each read as designed', async () => {
    await open([list([home, work])]);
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
  });

  it('opens an address to edit it, adds a new one, and goes back', async () => {
    await open([list([home, work])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit the address for Riya at work' }));
    expect(handlers.onEdit).toHaveBeenCalledWith('4');
    await fireEvent.press(screen.getByRole('button', { name: 'Add a new address' }));
    expect(handlers.onAdd).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to profile' }));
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
    answerAlert('Keep');
    expect(screen.getByText('Riya at work')).toBeTruthy();
  });

  it("deletes once confirmed, then shows Core's list again", async () => {
    await open([
      list([home, work]),
      { request: { query: ADDRESS_DELETE, variables: { id: '4' } }, result: { data: { addressDelete: true } } },
      list([home]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Delete the address for Riya at work' }));
    answerAlert('Delete');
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
    answerAlert('Delete');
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
