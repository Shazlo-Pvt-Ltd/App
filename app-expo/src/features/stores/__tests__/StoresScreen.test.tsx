import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { STORES_LIST } from '../api/stores';
import { StoresScreen } from '../screens/StoresScreen';

beforeAll(() => {
  initI18n();
});

const card = (name: string, extra: object = {}) => ({
  __typename: 'StoreCard',
  kind: 'LABEL',
  vendorId: null,
  brand: name,
  name,
  city: null,
  logoUrl: null,
  genders: ['WOMEN', 'MEN'],
  previewImages: [`https://img.test/${name}-1.jpg`, `https://img.test/${name}-2.jpg`],
  ...extra,
});
const bulbul = card('Bulbul Fashions', {
  kind: 'LOCAL',
  vendorId: 'v-2',
  brand: null,
  city: 'Mumbai',
  genders: ['WOMEN'],
  previewImages: ['https://img.test/bulbul-1.jpg'],
});
const marks = card('Marks & Spencer');
const zara = card('Zara', { logoUrl: 'https://img.test/zara-logo.png' });

const list = (search: string, stores: object[]): MockedResponse => ({
  request: { query: STORES_LIST, variables: { search } },
  result: { data: { stores } },
  maxUsageCount: 5,
});

const onOpen = jest.fn();

function open(mocks: MockedResponse[]) {
  return render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <StoresScreen onOpen={onOpen} />
    </MockedProvider>,
  );
}

const cardLabels = () =>
  screen
    .getAllByRole('button')
    .map((button) => button.props.accessibilityLabel as string)
    .filter((label) => label !== 'Try again');

beforeEach(() => jest.clearAllMocks());

describe('Stores (design screen "Stores")', () => {
  it('lists every store by name, with its photos, its logo or initials and its collections', async () => {
    await open([list('', [bulbul, marks, zara])]);
    expect(screen.getByRole('header', { name: 'Stores' })).toBeTruthy();
    expect(screen.getByText('Swipe one store at a time')).toBeTruthy();
    expect(await screen.findByText('Zara')).toBeTruthy();
    expect(cardLabels()).toEqual(['Bulbul Fashions, Women', 'Marks & Spencer, Women and Men', 'Zara, Women and Men']);
    expect(screen.getByText('Women')).toBeTruthy();
    expect(screen.getAllByText('Women · Men')).toHaveLength(2);
    // No logo: the initials of the first two words. A logo: no initials.
    expect(screen.getByText('BF')).toBeTruthy();
    expect(screen.getByText('MS')).toBeTruthy();
    expect(screen.queryByText('Z')).toBeNull();
    expect(screen.getAllByTestId('store-logo')).toHaveLength(1);
    // Only the photos Core sends: Bulbul has one.
    expect(screen.getAllByTestId('store-photo')).toHaveLength(5);
  });

  it('shows placeholders while Core is asked', async () => {
    await open([stillAsking(list('', []))]);
    expect(screen.getByTestId('stores-loading')).toBeTruthy();
  });

  it('searches Core once typing stops, and says when no store matches', async () => {
    await open([list('', [bulbul, marks, zara]), list('zar', [zara]), list('qq', [])]);
    await screen.findByText('Bulbul Fashions');
    await fireEvent.changeText(screen.getByLabelText('Search stores'), ' zar ');
    await waitFor(() => expect(screen.queryByText('Bulbul Fashions')).toBeNull());
    expect(cardLabels()).toEqual(['Zara, Women and Men']);
    await fireEvent.changeText(screen.getByLabelText('Search stores'), 'qq');
    expect(await screen.findByText('No store matches "qq".')).toBeTruthy();
  });

  it('keeps the list on screen while a search is asked', async () => {
    await open([list('', [bulbul, zara]), stillAsking(list('zar', []))]);
    await screen.findByText('Bulbul Fashions');
    await fireEvent.changeText(screen.getByLabelText('Search stores'), 'zar');
    // Past the wait before Core is asked.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)));
    expect(screen.getByText('Bulbul Fashions')).toBeTruthy();
    expect(screen.queryByTestId('stores-loading')).toBeNull();
  });

  it("stops a search at Core's 80 characters", async () => {
    await open([list('', [zara])]);
    expect(screen.getByLabelText('Search stores').props.maxLength).toBe(80);
  });

  it('says when Core has no store yet', async () => {
    await open([list('', [])]);
    expect(
      await screen.findByText('No stores to swipe yet. Stores show here once they have pieces in Shazlo.'),
    ).toBeTruthy();
  });

  it('says when the phone is offline, and tries again', async () => {
    await open([
      { request: { query: STORES_LIST, variables: { search: '' } }, error: new Error('Network request failed') },
      list('', [zara]),
    ]);
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Zara')).toBeTruthy();
  });

  it('says when Core could not list the stores', async () => {
    await open([
      {
        request: { query: STORES_LIST, variables: { search: '' } },
        result: { errors: [{ message: 'refused', extensions: { code: 'rate_limited' } }] },
      },
    ]);
    expect(await screen.findByText('Could not load the stores.')).toBeTruthy();
  });

  it('opens the store tapped', async () => {
    await open([list('', [bulbul, zara])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Bulbul Fashions, Women' }));
    expect(onOpen).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'LOCAL', vendorId: 'v-2', name: 'Bulbul Fashions', genders: ['WOMEN'] }),
    );
  });
});
