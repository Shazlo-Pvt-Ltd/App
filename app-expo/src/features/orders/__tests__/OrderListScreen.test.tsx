import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { ORDERS, ORDERS_PAGE } from '../api/orders';
import { OrderListScreen } from '../screens/OrderListScreen';

beforeAll(() => {
  initI18n();
});

const today = new Date().toISOString();
const nov = (day: number) => new Date(2026, 10, day, 11, 0).toISOString();

function order(n: number, overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Order',
    id: `o${n}`,
    number: `SHZ-2026-${String(n).padStart(6, '0')}`,
    status: 'PLACED',
    paymentMethod: 'COD',
    totalPaise: 354_900,
    placedAt: today,
    cursor: `c${n}`,
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Kalki Studio' },
    items: [
      { __typename: 'OrderItem', id: `o${n}-a`, imageUrl: 'https://img.example/a.jpg', quantity: 1 },
      { __typename: 'OrderItem', id: `o${n}-b`, imageUrl: null, quantity: 1 },
    ],
    history: [{ __typename: 'StatusStep', status: 'PLACED', at: today }],
    ...overrides,
  };
}

const page = (orders: object[], cursor?: string): MockedResponse => ({
  request: { query: ORDERS, variables: cursor ? { cursor, limit: ORDERS_PAGE } : { limit: ORDERS_PAGE } },
  result: { data: { orders } },
});

const handlers = { onBack: jest.fn(), onOpen: jest.fn(), onStartSwiping: jest.fn() };

async function open(mocks: MockedResponse[]) {
  const cache = createCache();
  const tree = (visit: number) => (
    <MockedProvider mocks={mocks} cache={cache}>
      <OrderListScreen visit={visit} {...handlers} />
    </MockedProvider>
  );
  const view = await render(tree(1));
  return { comeBack: () => view.rerender(tree(2)) };
}

beforeEach(() => jest.clearAllMocks());

describe('Your orders', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(page([order(123)]))]);
    expect(screen.getByTestId('orders-loading')).toBeTruthy();
  });

  it('lists each order as designed, newest first', async () => {
    await open([
      page([
        order(123),
        order(97, {
          status: 'SHIPPED',
          paymentMethod: 'UPI_ON_DELIVERY',
          totalPaise: 355_000,
          placedAt: nov(12),
          vendor: { __typename: 'Vendor', id: 'v2', name: 'Bandhej House' },
          items: [{ __typename: 'OrderItem', id: 'x', imageUrl: null, quantity: 1 }],
        }),
        order(34, {
          status: 'REFUNDED',
          totalPaise: 129_900,
          placedAt: nov(1),
          history: [
            { __typename: 'StatusStep', status: 'PLACED', at: nov(1) },
            { __typename: 'StatusStep', status: 'RETURNED', at: nov(4) },
            { __typename: 'StatusStep', status: 'REFUNDED', at: nov(6) },
          ],
        }),
        order(19, {
          status: 'CANCELLED',
          totalPaise: 185_000,
          placedAt: nov(9),
          items: [{ __typename: 'OrderItem', id: 'y', imageUrl: null, quantity: 1 }],
        }),
      ]),
    ]);
    expect(await screen.findByText('SHZ-2026-000123')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Your orders' })).toBeTruthy();
    expect(screen.getByText('Placed')).toBeTruthy();
    expect(screen.getByText('2 items · ₹3,549')).toBeTruthy();
    expect(screen.getByText('Today · Cash on delivery')).toBeTruthy();
    expect(screen.getByText('Shipped')).toBeTruthy();
    expect(screen.getByText('Bandhej House')).toBeTruthy();
    expect(screen.getByText('1 item · ₹3,550')).toBeTruthy();
    expect(screen.getByText('12 Nov · UPI on delivery')).toBeTruthy();
    expect(screen.getByText('Returned 4 Nov · Refund sent')).toBeTruthy();
    expect(screen.getByText('1 item · ₹1,850')).toBeTruthy();
    expect(screen.getByText('9 Nov · Cancelled')).toBeTruthy();
  });

  it('opens an order, and goes back to Profile', async () => {
    await open([page([order(123)])]);
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Order SHZ-2026-000123 from Kalki Studio, Placed' }),
    );
    expect(handlers.onOpen).toHaveBeenCalledWith('o123');
    await fireEvent.press(screen.getByRole('button', { name: 'Back to profile' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('loads the next page from the last order when the end of the list is reached, and stops at a short page', async () => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    const next = jest.fn(() => ({ data: { orders: [order(100), order(99)] } }));
    await open([
      page(first),
      { request: { query: ORDERS, variables: { cursor: 'c181', limit: ORDERS_PAGE } }, result: next },
    ]);
    await screen.findByText('SHZ-2026-000200');
    expect(screen.getByTestId('orders-more')).toBeTruthy();
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await waitFor(() => expect(next).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByTestId('orders-more')).toBeNull());

    // The short page was the last: reaching the end again asks for nothing more.
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(next).toHaveBeenCalledTimes(1);
  });

  it('asks Core again when it comes back into view, showing an order placed meanwhile', async () => {
    const { comeBack } = await open([page([order(123)]), page([order(124), order(123)])]);
    await screen.findByText('SHZ-2026-000123');
    await comeBack();
    expect(await screen.findByText('SHZ-2026-000124')).toBeTruthy();
  });

  it('says when there are no orders yet, and offers to start swiping', async () => {
    await open([page([])]);
    expect(await screen.findByText('No orders yet')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));
    expect(handlers.onStartSwiping).toHaveBeenCalled();
  });

  it('says when it is offline, and tries again', async () => {
    await open([
      { request: { query: ORDERS, variables: { limit: ORDERS_PAGE } }, error: new Error('Network request failed') },
      page([order(123)]),
    ]);
    expect(await screen.findByText('You are offline. Your orders show when you are back online.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('SHZ-2026-000123')).toBeTruthy();
  });
});
