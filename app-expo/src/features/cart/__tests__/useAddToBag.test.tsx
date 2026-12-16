import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { renderHook } from '@testing-library/react-native';
import type { ReactNode } from 'react';

import { initI18n } from '../../../lib/i18n';
import { CART_ADD } from '../api/addToBag';
import { useAddToBag } from '../hooks/useAddToBag';

beforeAll(() => {
  initI18n();
});

const request = { query: CART_ADD, variables: { variantId: 'v1', quantity: 1 } };
const refused = (code: string): MockedResponse => ({
  request,
  result: { errors: [{ message: 'refused', extensions: { code } }] },
});

async function add(mock: MockedResponse) {
  const wrapper = ({ children }: { children: ReactNode }) => <MockedProvider mocks={[mock]}>{children}</MockedProvider>;
  const { result } = await renderHook(() => useAddToBag(), { wrapper });
  return result.current('v1');
}

describe('adding to the bag', () => {
  it('says it was added, after one of the size went into the bag', async () => {
    const answer = await add({
      request,
      result: { data: { cartAdd: { __typename: 'Cart', subtotalPaise: 0, lines: [] } } },
    });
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
    expect(await add(refused(code))).toEqual({ ok: false, message });
  });

  it('says the phone is offline when the request never reached Core', async () => {
    expect(await add({ request, error: new Error('Network request failed') })).toEqual({
      ok: false,
      message: 'You are offline. Try again when you are back online.',
    });
  });
});
