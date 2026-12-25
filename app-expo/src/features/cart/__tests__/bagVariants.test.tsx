import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { useApolloClient } from '@apollo/client/react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { createCache } from '../../../infrastructure/graphql/cache';
import { CART_ADD } from '../api/addToBag';
import { BAG } from '../api/bag';
import { useBagPieces, useBagVariantIds } from '../api/bagVariants';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';

let mockSession: { status: string; uid?: string } = { status: 'customer', uid: 'u1' };
jest.mock('../../../session/SessionProvider', () => ({ useSessionState: () => mockSession }));

function line(id: string, variantId: string, size: string) {
  return {
    __typename: 'CartLine',
    id,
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
const cart = (lines: ReturnType<typeof line>[]) => ({ __typename: 'Cart', subtotalPaise: 100, lines });

function variantIds(mocks: MockedResponse[] | HeldAnswers) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MockedProvider {...answersFrom(mocks)} cache={createCache()}>
      {children}
    </MockedProvider>
  );
  return renderHook(() => ({ ids: useBagVariantIds(), client: useApolloClient() }), { wrapper });
}

beforeEach(() => {
  mockSession = { status: 'customer', uid: 'u1' };
});

describe('the sizes already in the bag', () => {
  it('holds the variant id of every line in the bag', async () => {
    const answers = heldAnswers([
      { request: { query: BAG }, result: { data: { cart: cart([line('l1', 'p1-s', 'S'), line('l2', 'p1-m', 'M')]) } } },
    ]);
    const { result } = await variantIds(answers);
    expect(result.current.ids.size).toBe(0);
    await act(async () => answers.release());
    await waitFor(() => expect([...result.current.ids].sort()).toEqual(['p1-m', 'p1-s']));
    expect(result.current.ids.has('p1-l')).toBe(false);
  });

  it('is empty for a guest, and does not ask Core for a bag they cannot have', async () => {
    mockSession = { status: 'guest', uid: 'u1' };
    const asked = jest.fn(() => ({ data: { cart: cart([line('l1', 'p1-s', 'S')]) } }));
    const { result } = await variantIds([{ request: { query: BAG }, result: asked }]);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current.ids.size).toBe(0);
    expect(asked).not.toHaveBeenCalled();
  });

  it('keeps the same set between renders while the bag is unchanged', async () => {
    const { result, rerender } = await variantIds([
      { request: { query: BAG }, result: { data: { cart: cart([line('l1', 'p1-s', 'S')]) } } },
    ]);
    await waitFor(() => expect(result.current.ids.has('p1-s')).toBe(true));
    const first = result.current.ids;
    await rerender({});
    expect(result.current.ids).toBe(first);
  });

  it('follows an add to bag, because the add returns the whole bag', async () => {
    const { result } = await variantIds([
      { request: { query: BAG }, result: { data: { cart: cart([line('l1', 'p1-s', 'S')]) } } },
      {
        request: { query: CART_ADD, variables: { variantId: 'p1-m', quantity: 1 } },
        result: { data: { cartAdd: cart([line('l1', 'p1-s', 'S'), line('l2', 'p1-m', 'M')]) } },
      },
    ]);
    await waitFor(() => expect(result.current.ids.has('p1-s')).toBe(true));
    await act(async () => {
      await result.current.client.mutate({ mutation: CART_ADD, variables: { variantId: 'p1-m', quantity: 1 } });
    });
    expect(result.current.ids.has('p1-m')).toBe(true);
  });
});

describe('the bag as the checkout review compares it', () => {
  it('is null until the bag is read, then each size with how many of it', async () => {
    const answers = heldAnswers([
      { request: { query: BAG }, result: { data: { cart: cart([line('l1', 'p1-s', 'S'), line('l2', 'p1-m', 'M')]) } } },
    ]);
    const wrapper = ({ children }: { children: ReactNode }) => (
      <MockedProvider {...answersFrom(answers)} cache={createCache()}>
        {children}
      </MockedProvider>
    );
    const { result } = await renderHook(() => useBagPieces(), { wrapper });
    expect(result.current).toBeNull();
    await act(async () => answers.release());
    await waitFor(() =>
      expect(result.current).toEqual([
        { variantId: 'p1-s', quantity: 1 },
        { variantId: 'p1-m', quantity: 1 },
      ]),
    );
  });
});
