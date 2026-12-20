import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { PRODUCT_DETAILS } from '../api/productDetails';
import { ProductDetailsBody } from '../components/ProductDetailsBody';

beforeAll(() => {
  initI18n();
});

const request = { query: PRODUCT_DETAILS, variables: { id: 'p1' } };

function answer(product: Record<string, unknown> | null): MockedResponse {
  return {
    request,
    result: { data: { product: product && { __typename: 'Product', id: 'p1', ...product } } },
  };
}

const details = {
  description: 'High-rise barrel jeans with a curved leg.',
  fabric: '100% cotton',
  returnable: true,
  returnWindowDays: 7,
};

const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks}>
      <ProductDetailsBody productId="p1" />
    </MockedProvider>,
  );

describe('the back of a card', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(answer(details))]);
    expect(screen.getByTestId('product-details-loading')).toBeTruthy();
  });

  it('shows description, material and the return window from Core', async () => {
    await open([answer(details)]);
    expect(await screen.findByText('High-rise barrel jeans with a curved leg.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Description' })).toBeTruthy();
    expect(screen.getByText('100% cotton')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Return and delivery' })).toBeTruthy();
    expect(screen.getByText('Easy 7-day return policy.')).toBeTruthy();
  });

  it('leaves out a section Core has nothing for, and says when a piece cannot be returned', async () => {
    await open([answer({ ...details, description: null, fabric: '', returnable: false, returnWindowDays: 0 })]);
    expect(await screen.findByText('This piece cannot be returned.')).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Description' })).toBeNull();
    expect(screen.queryByRole('header', { name: 'Material' })).toBeNull();
  });

  it('says so when the piece is no longer available', async () => {
    await open([answer(null)]);
    expect(await screen.findByText('This piece is no longer available.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('offers to try again when loading fails, and shows the details once it works', async () => {
    await open([{ request, error: new Error('offline') }, answer(details)]);
    expect(await screen.findByText('Could not load the details.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('100% cotton')).toBeTruthy();
  });
});
