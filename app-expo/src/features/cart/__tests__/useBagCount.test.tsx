import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { useApolloClient } from '@apollo/client/react';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { createCache } from '../../../infrastructure/graphql/cache';
import { CART_ADD } from '../api/addToBag';
import { BAG, useBagCount } from '../api/bag';

function line(id: string, quantity: number) {
  return {
    __typename: 'CartLine',
    id,
    quantity,
    variant: { __typename: 'Variant', id: `${id}-v`, size: 'M', pricePaise: 100, mrpPaise: 100, inStock: true },
    product: {
      __typename: 'Product',
      id: `${id}-p`,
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

async function count(isCustomer: boolean, mocks: MockedResponse[]) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MockedProvider mocks={mocks} cache={createCache()}>
      {children}
    </MockedProvider>
  );
  return renderHook(() => ({ count: useBagCount(isCustomer), client: useApolloClient() }), { wrapper });
}

describe('the bag badge', () => {
  it('counts every piece in the bag, quantities included', async () => {
    const { result } = await count(true, [
      { request: { query: BAG }, result: { data: { cart: cart([line('a', 2), line('b', 1)]) } } },
    ]);
    await waitFor(() => expect(result.current.count).toBe(3));
  });

  it('shows nothing for a guest, and does not ask Core for a bag they cannot have', async () => {
    const asked = jest.fn(() => ({ data: { cart: cart([line('a', 2)]) } }));
    const { result } = await count(false, [{ request: { query: BAG }, result: asked }]);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(result.current.count).toBeNull();
    expect(asked).not.toHaveBeenCalled();
  });

  it('follows an add to bag from Discover, because the add returns the whole bag', async () => {
    const { result } = await count(true, [
      { request: { query: BAG }, result: { data: { cart: cart([line('a', 1)]) } } },
      {
        request: { query: CART_ADD, variables: { variantId: 'b-v', quantity: 1 } },
        result: { data: { cartAdd: cart([line('a', 1), line('b', 1)]) } },
      },
    ]);
    await waitFor(() => expect(result.current.count).toBe(1));
    await act(async () => {
      await result.current.client.mutate({ mutation: CART_ADD, variables: { variantId: 'b-v', quantity: 1 } });
    });
    expect(result.current.count).toBe(2);
  });
});
