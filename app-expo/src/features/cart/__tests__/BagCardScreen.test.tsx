import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { CART_ADD } from '../api/addToBag';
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
  shareUrl: 'https://www.shazlo.store/p/grey-muse-casual-shirt--p1',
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
const onMoveToCloset = jest.fn(async () => ({ saved: true }));
const open = (mocks: MockedResponse[], lineId = 'l1') =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <BagCardScreen lineId={lineId} onBack={onBack} renderDetails={renderDetails} onMoveToCloset={onMoveToCloset} />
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

  it('adds another size as a line of its own, leaving the line it opened as it is', async () => {
    const small = { ...line, id: 'l2', quantity: 1, variant: variant('s', 'S') };
    await open([
      bag([line]),
      card({}),
      {
        request: { query: CART_ADD, variables: { variantId: 's', quantity: 1 } },
        result: { data: { cartAdd: cart([line, small]) } },
      },
    ]);
    // Nothing is swiped on this card, so it does not say to swipe up.
    await screen.findByRole('button', { name: 'M, selected' });
    expect(screen.queryByText(/swipe up/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add size/ })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add size S' }));

    expect(await screen.findByText('Size S added to your bag')).toBeTruthy();
    // Back to the line's own size; the line itself was never changed.
    expect(screen.getByRole('button', { name: 'M, selected' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add size/ })).toBeNull();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("offers nothing for the line's own size, and does not add a size the bag already holds", async () => {
    const small = { ...line, id: 'l2', quantity: 1, variant: variant('s', 'S') };
    await open([bag([line, small]), card({})]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select S' }));
    expect(screen.getByRole('button', { name: 'Size S is in your bag' })).toBeDisabled();
    // Tapping the line's own size again takes the offer away.
    await fireEvent.press(screen.getByRole('button', { name: 'Select M' }));
    expect(screen.getByRole('button', { name: 'M, selected' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^(Add size|Size .+ is in your bag)/ })).toBeNull();
  });

  it('offers no other size of a piece that can no longer be bought here', async () => {
    await open([
      bag([line]),
      {
        request: { query: BAG_CARD, variables: { id: 'p1' } },
        result: { data: { product: { ...product, buyable: false, variants: [variant('s', 'S'), variant('m', 'M')] } } },
      },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select S' }));
    expect(screen.queryByRole('button', { name: /^Add size/ })).toBeNull();
  });

  it('says why when Core does not add the other size, and keeps it picked', async () => {
    await open([
      bag([line]),
      card({}),
      {
        request: { query: CART_ADD, variables: { variantId: 's', quantity: 1 } },
        result: { errors: [{ message: 'refused', extensions: { code: 'stock_unavailable' } }] },
      },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add size S' }));
    expect(await screen.findByText('That size just sold out.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'S, selected' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add size S' })).toBeEnabled();
  });

  it('offers Share with the link Core gave', async () => {
    await open([bag([line]), card({})]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Share' }));
    expect(screen.getByText('shazlo.store/p/grey-muse-casual-shirt--p1')).toBeTruthy();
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

  it('moves the piece to a closet: saved first, then out of the bag (P4b)', async () => {
    await open([
      bag([line]),
      card({}),
      { request: { query: CART_REMOVE, variables: { lineId: 'l1' } }, result: { data: { cartRemove: cart([]) } } },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Move to closet' }));
    expect(onMoveToCloset).toHaveBeenCalledWith(expect.objectContaining({ id: 'l1' }));
    await waitFor(() => expect(onBack).toHaveBeenCalledTimes(1));
  });

  it('keeps the piece in the bag when it was not saved to a closet', async () => {
    onMoveToCloset.mockResolvedValueOnce({ saved: false });
    // Core would remove it if asked: the piece stays only because it is not asked.
    await open([
      bag([line]),
      card({}),
      { request: { query: CART_REMOVE, variables: { lineId: 'l1' } }, result: { data: { cartRemove: cart([]) } } },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Move to closet' }));
    await waitFor(() => expect(onMoveToCloset).toHaveBeenCalled());
    // Long enough for a removal, had one been asked, to come back.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onBack).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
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
