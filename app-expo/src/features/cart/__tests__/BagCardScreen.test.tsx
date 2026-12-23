import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Text } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import type { CardFace, ColorScheme } from '../../../ui';
import { CART_ADD } from '../api/addToBag';
import { BAG, CART_REMOVE } from '../api/bag';
import { BAG_CARD } from '../api/bagCard';
import { BagCardScreen } from '../screens/BagCardScreen';
import { diffColours, findLightOnlyColours, renderInScheme, styleOf, type HostTree } from '../../../test/theme';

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
// The card's product as Core sends a piece with under 3 approved reviews and no size chart.
const unrated = { rating: null, sizeChart: null };
const rated = {
  rating: { __typename: 'Rating', average: 4.6, count: 4000 },
  sizeChart: {
    __typename: 'SizeChart',
    sizeGroup: 'tops',
    unit: 'cm',
    columns: ['chest', 'shoulder', 'sleeve', 'length'],
    rows: [
      { __typename: 'SizeChartRow', size: 'S', values: [96.5, 43, 61, 71] },
      { __typename: 'SizeChartRow', size: 'M', values: [101.5, 44.5, 62, null] },
    ],
    photoUrl: null,
  },
};
const card = (value: object | null): MockedResponse => ({
  request: { query: BAG_CARD, variables: { id: 'p1' } },
  result: {
    data: {
      product: value && {
        ...product,
        ...unrated,
        variants: [variant('s', 'S'), variant('m', 'M'), variant('xl', 'XL', false)],
        ...value,
      },
    },
  },
});

const onBack = jest.fn();
const renderDetails = jest.fn((id: string) => <Text>Sections of {id}</Text>);
const onMoveToCloset = jest.fn(async () => ({ saved: true }));
const open = (mocks: MockedResponse[], lineId = 'l1', initialFace?: CardFace) =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <BagCardScreen
        lineId={lineId}
        onBack={onBack}
        renderDetails={renderDetails}
        onMoveToCloset={onMoveToCloset}
        initialFace={initialFace}
      />
    </MockedProvider>,
  );

beforeEach(() => jest.clearAllMocks());

describe("a bag piece's own card", () => {
  it('shows the card with no size chosen, under the way back to My Bag, then Move to closet and Remove (S-30)', async () => {
    await open([bag([line]), card(rated)]);
    expect(await screen.findByText('Grey Muse Casual Shirt')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'My Bag' })).toBeTruthy();
    // The line is M, but no size is marked on the card, as in the design.
    expect(screen.getByRole('button', { name: 'Select M' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /selected$/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'XL, sold out' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Move to closet' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeEnabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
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
    await screen.findByRole('button', { name: 'Select S' });
    expect(screen.queryByText(/swipe up/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add size/ })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    // The picked size takes Move to closet's place.
    expect(screen.queryByRole('button', { name: 'Move to closet' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Add size S' }));

    expect(await screen.findByText('Size S added to your bag')).toBeTruthy();
    // Nothing picked again; the line itself was never changed.
    expect(screen.getByRole('button', { name: 'Select S' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Add size/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move to closet' })).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });

  it("does not add a size the bag already holds, its own line's included", async () => {
    const small = { ...line, id: 'l2', quantity: 1, variant: variant('s', 'S') };
    await open([bag([line, small]), card({})]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select S' }));
    expect(screen.getByRole('button', { name: 'Size S is in your bag' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Select M' }));
    expect(screen.getByRole('button', { name: 'Size M is in your bag' })).toBeDisabled();
    // Tapping the picked size again takes the offer away.
    await fireEvent.press(screen.getByRole('button', { name: 'M, selected' }));
    expect(screen.queryByRole('button', { name: /^(Add size|Size .+ is in your bag)/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Move to closet' })).toBeTruthy();
  });

  it('offers no other size of a piece that can no longer be bought here', async () => {
    await open([
      bag([line]),
      {
        request: { query: BAG_CARD, variables: { id: 'p1' } },
        result: {
          data: {
            product: { ...product, ...unrated, buyable: false, variants: [variant('s', 'S'), variant('m', 'M')] },
          },
        },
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

  it('opens on the size guide when asked, and turns back to the front', async () => {
    await open([bag([line]), card(rated)], 'l1', 'sizeGuide');
    expect(await screen.findByRole('header', { name: 'Size guide' })).toBeTruthy();
    expect(screen.getByText('Grey Muse Casual Shirt · in cm')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('header', { name: 'Size guide' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Select M' })).toBeTruthy();
  });

  it("turns to the size guide from the card's Size guide link", async () => {
    await open([bag([line]), card(rated)]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Size guide' }));
    expect(screen.getByRole('header', { name: 'Size guide' })).toBeTruthy();
  });

  it('offers no Size guide for a piece without a size chart', async () => {
    await open([bag([line]), card({})], 'l1', 'sizeGuide');
    // Without a chart the front shows, with no link.
    expect(await screen.findByRole('button', { name: 'Select M' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Size guide' })).toBeNull();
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
    await fireEvent.press(screen.getByRole('button', { name: 'Back to bag' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('still offers Remove when the piece itself is gone from Shazlo', async () => {
    await open([bag([line]), card(null)]);
    expect(await screen.findByText('This piece is no longer available. You can remove it from your bag.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy();
  });
});

describe("a bag piece's own card in each theme", () => {
  const refusedAdd: MockedResponse = {
    request: { query: CART_ADD, variables: { variantId: 's', quantity: 1 } },
    result: { errors: [{ message: 'refused', extensions: { code: 'stock_unavailable' } }] },
  };

  /** S-30 with S picked (Add size S in Move to closet's place) and the toast up (Core refused the add). */
  async function openWithToast(scheme: ColorScheme) {
    const result = await renderInScheme(
      <MockedProvider mocks={[bag([line]), card({}), refusedAdd]} cache={createCache()}>
        <BagCardScreen lineId="l1" onBack={onBack} renderDetails={renderDetails} onMoveToCloset={onMoveToCloset} />
      </MockedProvider>,
      scheme,
    );
    await fireEvent.press(await screen.findByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add size S' }));
    await screen.findByText('That size just sold out.');
    return result;
  }

  /** The colours of the card front's title, as drawn: kept in both themes (it sits on the photo). */
  const frontTitle = () => styleOf(within(screen.getByTestId('bag-card')).getAllByText('Grey Muse Casual Shirt')[0]!);

  it('draws S-30 in dark: an ink page, Remove on the card colour, an amber Add size and a paper toast', async () => {
    const result = await openWithToast('dark');
    expect(styleOf(screen.getByTestId('bag-card-screen')).backgroundColor).toBe('#0E0B09');

    const remove = screen.getByRole('button', { name: 'Remove' });
    expect(styleOf(remove)).toMatchObject({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(styleOf(within(remove).getByText('Remove')).color).toBe('#FFFCE3');

    const add = screen.getByRole('button', { name: 'Add size S' });
    expect(styleOf(add).backgroundColor).toBe('#FAB62A');
    expect(styleOf(within(add).getByText('Add size S')).color).toBe('#17120E');

    expect(styleOf(screen.getByTestId('bag-card-notice')).backgroundColor).toBe('rgba(58, 48, 42, 0.96)');
    expect(styleOf(screen.getByText('That size just sold out.')).color).toBe('#FFFCE3');

    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('keeps the card front as it is in light, and changes every other colour', async () => {
    const light = await openWithToast('light');
    const lightTitle = frontTitle();
    expect(lightTitle.color).toBe('#FFFFFF');
    const lightTree = light.toJSON() as HostTree;
    expect(styleOf(screen.getByTestId('bag-card-screen')).backgroundColor).toBe('#FFFFFF');
    expect(styleOf(screen.getByText('That size just sold out.')).color).toBe('#FFFFFF');
    await light.unmount();

    const dark = await openWithToast('dark');
    // Text on the photo is the same in both themes (dark.md conflict 2).
    expect(frontTitle().color).toBe(lightTitle.color);
    const darkTree = dark.toJSON() as HostTree;
    // The card itself is C0-ui's (ProductCardFront's own tests sweep it): it keeps its photo colours.
    expect(diffColours(lightTree, darkTree, { allow: { testIDs: ['bag-card'] } })).toEqual([]);
  });
});
