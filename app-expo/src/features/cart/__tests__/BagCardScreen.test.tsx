import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { BAG, CART_REMOVE } from '../api/bag';
import { BAG_CARD } from '../api/bagCard';
import { BagCardScreen } from '../screens/BagCardScreen';

beforeAll(() => {
  initI18n();
});

const variant = (id: string, size: string, inStock = true) => ({
  __typename: 'Variant',
  id,
  size,
  pricePaise: 179_900,
  mrpPaise: 239_900,
  inStock,
});

const product = {
  __typename: 'Product',
  id: 'p1',
  title: 'Grey Muse Casual Shirt',
  brandName: 'Bonkers Corner',
  vendor: { __typename: 'Vendor', id: 'v1', name: 'Store' },
  images: [{ __typename: 'ProductImage', url: 'https://img.example/p1.jpg', position: 0 }],
  minPricePaise: 179_900,
  buyable: true,
  externalUrl: null,
};

const line = { __typename: 'CartLine', id: 'l1', quantity: 2, variant: variant('m', 'M'), product };
const cart = (lines: (typeof line)[]) => ({ __typename: 'Cart', subtotalPaise: 359_800, lines });

const bag = (lines: (typeof line)[]): MockedResponse => ({
  request: { query: BAG },
  result: { data: { cart: cart(lines) } },
});
const card = (value: object | null): MockedResponse => ({
  request: { query: BAG_CARD, variables: { id: 'p1' } },
  result: {
    data: {
      product: value && { ...product, variants: [variant('s', 'S'), variant('m', 'M'), variant('xl', 'XL', false)] },
    },
  },
});

const onBack = jest.fn();
const renderDetails = jest.fn((id: string) => <Text>Sections of {id}</Text>);
const open = (mocks: MockedResponse[], lineId = 'l1') =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <BagCardScreen lineId={lineId} onBack={onBack} renderDetails={renderDetails} />
    </MockedProvider>,
  );

beforeEach(() => jest.clearAllMocks());

describe("a bag piece's own card", () => {
  it('shows the card with the size that is in the bag, under the way back to My Bag', async () => {
    await open([bag([line]), card({})]);
    expect(await screen.findByText('Grey Muse Casual Shirt')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'My Bag' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'M, selected' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'XL, sold out' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to bag' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('keeps the size in the bag as it is when another size is tapped', async () => {
    await open([bag([line]), card({})]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select S' }));
    expect(screen.getByRole('button', { name: 'M, selected' })).toBeTruthy();
  });

  it('turns over to its details and back', async () => {
    await open([bag([line]), card({})]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Flip card for details' }));
    expect(screen.getByText('Sections of p1')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Flip back to photo' }));
    expect(screen.queryByText('Sections of p1')).toBeNull();
  });

  it('removes the piece from the bag and goes back once Core has removed it', async () => {
    await open([
      bag([line]),
      card({}),
      { request: { query: CART_REMOVE, variables: { lineId: 'l1' } }, result: { data: { cartRemove: cart([]) } } },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
    // The card stays until the screen goes back: no "no longer in your bag" in between.
    expect(screen.getByText('Grey Muse Casual Shirt')).toBeTruthy();
    expect(screen.queryByText('This piece is no longer in your bag.')).toBeNull();
  });

  it('stays and says why when Core refuses the removal', async () => {
    await open([
      bag([line]),
      card({}),
      { request: { query: CART_REMOVE, variables: { lineId: 'l1' } }, error: new Error('offline') },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove' }));
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
  });

  it('says so when the piece is no longer in the bag', async () => {
    await open([bag([])]);
    expect(await screen.findByText('This piece is no longer in your bag.')).toBeTruthy();
    // The message's own button (the bar's back button has the same name).
    await fireEvent.press(screen.getAllByRole('button', { name: 'Back to bag' }).at(-1)!);
    expect(onBack).toHaveBeenCalled();
  });

  it('still offers Remove when the piece itself is gone from Shazlo', async () => {
    await open([bag([line]), card(null)]);
    expect(await screen.findByText('This piece is no longer available. You can remove it from your bag.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
  });
});
