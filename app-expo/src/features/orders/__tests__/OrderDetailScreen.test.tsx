import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { ORDER, ORDER_CANCEL } from '../api/order';
import { OrderDetailScreen } from '../screens/OrderDetailScreen';

beforeAll(() => {
  initI18n();
});

const today = new Date().toISOString();

function order(overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Order',
    id: 'o31',
    number: 'SHZ-2026-000031',
    status: 'PLACED',
    paymentMethod: 'COD',
    totalPaise: 609_800,
    placedAt: today,
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Kalki Studio' },
    items: [
      {
        __typename: 'OrderItem',
        id: 'i1',
        title: 'Silk Lehenga 50',
        size: 'XL',
        imageUrl: 'https://img.example/a.jpg',
        unitPricePaise: 269_900,
        quantity: 1,
      },
      {
        __typename: 'OrderItem',
        id: 'i2',
        title: 'Cotton Dupatta',
        size: null,
        imageUrl: null,
        unitPricePaise: 169_950,
        quantity: 2,
      },
    ],
    history: [{ __typename: 'StatusStep', status: 'PLACED', at: today }],
    ...overrides,
  };
}

const answer = (value: object | null): MockedResponse => ({
  request: { query: ORDER, variables: { id: 'o31' } },
  result: { data: { order: value } },
});

const cancelled = {
  __typename: 'Order',
  id: 'o31',
  status: 'CANCELLED',
  history: [
    { __typename: 'StatusStep', status: 'PLACED', at: today },
    { __typename: 'StatusStep', status: 'CANCELLED', at: today },
  ],
};

const handlers = { onBack: jest.fn(), onHelp: jest.fn() };
const open = (mocks: MockedResponse[]) =>
  render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <OrderDetailScreen orderId="o31" {...handlers} />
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

describe('Order details', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(answer(order()))]);
    expect(screen.getByTestId('order-loading')).toBeTruthy();
  });

  it('shows the order as designed: status, timeline, pieces, total and how it is paid', async () => {
    await open([answer(order())]);
    expect(await screen.findByText('SHZ-2026-000031')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Order details' })).toBeTruthy();
    expect(screen.getAllByText('Placed')).toHaveLength(2); // the pill and the first step
    expect(screen.getByText('Today')).toBeTruthy();
    expect(screen.getByText('Confirmed')).toBeTruthy();
    expect(screen.getByText('Shipped')).toBeTruthy();
    expect(screen.getByText('Delivered')).toBeTruthy();
    expect(screen.getByText('Kalki Studio · 3 items')).toBeTruthy();
    expect(screen.getByText('Silk Lehenga 50')).toBeTruthy();
    expect(screen.getByText('XL × 1')).toBeTruthy();
    expect(screen.getByText('₹2,699')).toBeTruthy();
    expect(screen.getByText('× 2')).toBeTruthy();
    expect(screen.getByText('₹3,399')).toBeTruthy();
    expect(screen.getByText('Pay by cash on delivery')).toBeTruthy();
    expect(screen.getByText('₹6,098')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Get help with this order' }));
    expect(handlers.onHelp).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to orders' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('cancels the order after asking, and shows it cancelled', async () => {
    await open([
      answer(order()),
      { request: { query: ORDER_CANCEL, variables: { id: 'o31' } }, result: { data: { orderCancel: cancelled } } },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel order' }));
    expect(Alert.alert).toHaveBeenCalledWith(
      'Cancel this order?',
      'Kalki Studio will not send it, and you pay nothing.',
      expect.any(Array),
    );
    answerAlert('Cancel order');
    expect(await screen.findByText('Order cancelled')).toBeTruthy();
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
    expect(screen.getByText('Cancelled, nothing to pay')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
  });

  it('keeps the order when Keep order is chosen', async () => {
    const cancelCalled = jest.fn(() => ({ data: { orderCancel: cancelled } }));
    await open([answer(order()), { request: { query: ORDER_CANCEL, variables: { id: 'o31' } }, result: cancelCalled }]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel order' }));
    answerAlert('Keep order');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(cancelCalled).not.toHaveBeenCalled();
  });

  it('says when the shop has already sent it, and shows how it stands now', async () => {
    await open([
      answer(order()),
      {
        request: { query: ORDER_CANCEL, variables: { id: 'o31' } },
        result: { errors: [{ message: 'refused', extensions: { code: 'not_cancellable', extra: {} } }] },
      },
      answer(order({ status: 'SHIPPED' })),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel order' }));
    answerAlert('Cancel order');
    expect(await screen.findByText('This order can no longer be cancelled.')).toBeTruthy();
    // Read again from Core: shipped now, so no Cancel order (the pill and the step both say it).
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull());
    expect(screen.getAllByText('Shipped')).toHaveLength(2);
  });

  it('does not claim either way when Shazlo cannot be reached, and reads the order again', async () => {
    const again = jest.fn(() => ({ data: { order: order() } }));
    await open([
      answer(order()),
      { request: { query: ORDER_CANCEL, variables: { id: 'o31' } }, error: new Error('Network request failed') },
      { request: { query: ORDER, variables: { id: 'o31' } }, result: again },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel order' }));
    answerAlert('Cancel order');
    expect(
      await screen.findByText('Could not reach Shazlo. The status above is how the order stands now.'),
    ).toBeTruthy();
    await waitFor(() => expect(again).toHaveBeenCalled());
    expect(screen.queryByText('Order cancelled')).toBeNull();
  });

  it('offers no cancel once it is on its way, and says paid once delivered', async () => {
    await open([
      answer(
        order({
          status: 'DELIVERED',
          history: [
            { __typename: 'StatusStep', status: 'PLACED', at: today },
            { __typename: 'StatusStep', status: 'CONFIRMED', at: today },
            { __typename: 'StatusStep', status: 'SHIPPED', at: today },
            { __typename: 'StatusStep', status: 'DELIVERED', at: today },
          ],
        }),
      ),
    ]);
    expect(await screen.findByText('Paid by cash on delivery')).toBeTruthy();
    expect(screen.getAllByText('Today')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
  });

  it('says so when the order cannot be found', async () => {
    await open([answer(null)]);
    expect(await screen.findByText('This order could not be found.')).toBeTruthy();
  });
});
