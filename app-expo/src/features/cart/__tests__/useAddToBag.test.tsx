import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { CART_ADD } from '../api/addToBag';
import { BAG } from '../api/bag';
import { useAddToBag } from '../hooks/useAddToBag';

beforeAll(() => {
  initI18n();
});

function line(variantId: string, size: string | null) {
  return {
    __typename: 'CartLine',
    id: `line-${variantId}`,
    quantity: 1,
    variant: { __typename: 'Variant', id: variantId, size, pricePaise: 100, mrpPaise: 100, inStock: true },
    product: {
      __typename: 'Product',
      id: 'p1',
      title: 'Kurta',
      brandName: null,
      vendor: null,
      images: [],
      minPricePaise: 100,
      buyable: true,
      externalUrl: null,
    },
  };
}
const cart = (lines: ReturnType<typeof line>[]) => ({ __typename: 'Cart', subtotalPaise: 0, lines });
const bag = (lines: ReturnType<typeof line>[]): MockedResponse => ({
  request: { query: BAG },
  result: { data: { cart: cart(lines) } },
});

const request = { query: CART_ADD, variables: { variantId: 'v1', quantity: 1 } };
const refused = (code: string): MockedResponse => ({
  request,
  result: { errors: [{ message: 'refused', extensions: { code } }] },
});

async function add(mocks: MockedResponse[]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MockedProvider mocks={mocks} cache={createCache()}>
      {children}
    </MockedProvider>
  );
  const { result } = await renderHook(() => useAddToBag(), { wrapper });
  return result.current('v1');
}

/** The same phone adding the size again and again: one client, so what it learned carries over. */
async function addTwice(mocks: MockedResponse[]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MockedProvider mocks={mocks} cache={createCache()}>
      {children}
    </MockedProvider>
  );
  const { result } = await renderHook(() => useAddToBag(), { wrapper });
  return [await result.current('v1'), await result.current('v1')];
}

const lost: MockedResponse = { request, error: new Error('Network request failed') };
const noBag: MockedResponse = { request: { query: BAG }, error: new Error('Network request failed') };

describe('adding to the bag', () => {
  it('says it was added, after one of the size went into the bag', async () => {
    const answer = await add([bag([]), { request, result: { data: { cartAdd: cart([line('v1', 'M')]) } } }]);
    expect(answer).toEqual({ ok: true, message: 'Added to your bag' });
  });

  it('refuses a size the bag already holds without asking Core to add it', async () => {
    const added = jest.fn(() => ({ data: { cartAdd: cart([line('v1', 'M')]) } }));
    const answer = await add([bag([line('v2', 'S'), line('v1', 'M')]), { request, result: added }]);
    expect(answer).toEqual({ ok: false, message: 'Size M is already in your bag. You can change how many there.' });
    expect(added).not.toHaveBeenCalled();
  });

  it('says the piece is in the bag when it has no size', async () => {
    const added = jest.fn(() => ({ data: { cartAdd: cart([line('v1', null)]) } }));
    expect(await add([bag([line('v1', null)]), { request, result: added }])).toEqual({
      ok: false,
      message: 'This piece is already in your bag. You can change how many there.',
    });
    expect(added).not.toHaveBeenCalled();
  });

  it('still adds when the bag cannot be read: Core decides', async () => {
    const answer = await add([
      { request: { query: BAG }, error: new Error('down') },
      { request, result: { data: { cartAdd: cart([line('v1', 'M')]) } } },
    ]);
    expect(answer).toEqual({ ok: true, message: 'Added to your bag' });
  });

  it.each([
    ['stock_unavailable', 'That size just sold out.'],
    ['cart_full', 'Your bag is full.'],
    ['quantity_limit', 'Your bag is full.'],
    ['not_buyable', 'This piece cannot be added to the bag.'],
    ['cannot_add_to_cart', 'This piece cannot be added to the bag.'],
    ['something_new', 'Could not add to bag. Try again.'],
  ])('says why when Core refuses with %s, and never rejects', async (code, message) => {
    expect(await add([bag([]), refused(code)])).toEqual({ ok: false, message });
  });

  it("says it was added when only the answer was lost: Core's bag holds it", async () => {
    expect(await add([bag([]), lost, bag([line('v1', 'M')])])).toEqual({ ok: true, message: 'Added to your bag' });
  });

  it('does not make it two when the person tries again after a lost answer', async () => {
    const again = jest.fn(() => ({ data: { cartAdd: cart([line('v1', 'M')]) } }));
    // The bag cannot be read right after the lost answer; by the second tap it can.
    const answers = await addTwice([bag([]), lost, noBag, bag([line('v1', 'M')]), { request, result: again }]);
    expect(answers).toEqual([
      { ok: false, message: 'We could not check your bag. Look at your bag before you add it again.' },
      { ok: false, message: 'Size M is already in your bag. You can change how many there.' },
    ]);
    expect(again).not.toHaveBeenCalled();
  });

  it('adds nothing more while the bag still cannot be read', async () => {
    const again = jest.fn(() => ({ data: { cartAdd: cart([line('v1', 'M')]) } }));
    const answers = await addTwice([bag([]), lost, noBag, noBag, { request, result: again }]);
    expect(answers[1]).toEqual({
      ok: false,
      message: 'We could not check your bag. Look at your bag before you add it again.',
    });
    expect(again).not.toHaveBeenCalled();
  });

  it("adds it on the second try when Core's bag says the first never went in", async () => {
    const answers = await addTwice([
      bag([]),
      lost,
      noBag,
      bag([]),
      { request, result: { data: { cartAdd: cart([line('v1', 'M')]) } } },
    ]);
    expect(answers[1]).toEqual({ ok: true, message: 'Added to your bag' });
  });

  it('says the phone is offline when the request never reached Core', async () => {
    expect(await add([bag([]), lost, bag([])])).toEqual({
      ok: false,
      message: 'You are offline. Try again when you are back online.',
    });
  });
});
