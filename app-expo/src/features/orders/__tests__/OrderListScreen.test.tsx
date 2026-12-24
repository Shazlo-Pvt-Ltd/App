import Ionicons from '@expo/vector-icons/Ionicons';
import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { fontFamily, type ColorScheme } from '../../../ui';
import { ORDERS, ORDERS_PAGE } from '../api/orders';
import { OrderListScreen } from '../screens/OrderListScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';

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

/** A next page asked for and never answered: requests have no timeout. */
const unanswered = (cursor: string): MockedResponse => ({ request: page([], cursor).request, delay: Infinity });

const handlers = { onBack: jest.fn(), onOpen: jest.fn(), onStartSwiping: jest.fn() };

/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);
/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };

async function open(mocks: MockedResponse[] | HeldAnswers, scheme?: ColorScheme) {
  const cache = createCache();
  const tree = (visit: number) => (
    <MockedProvider {...answersFrom(mocks)} cache={cache}>
      <OrderListScreen visit={visit} {...handlers} />
    </MockedProvider>
  );
  const draw = (ui: ReactElement) => (scheme ? renderInScheme(ui, scheme) : render(ui));
  const view = await draw(tree(1));
  return { view, comeBack: () => view.rerender(tree(2)) };
}

beforeEach(() => jest.clearAllMocks());

describe('Your orders', () => {
  it('lists each order as designed, newest first', async () => {
    const answers = heldAnswers([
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
    await open(answers);
    expect(screen.getByTestId('orders-loading')).toBeTruthy();
    await act(async () => answers.release());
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

  it('draws the header and each card as in S-35', async () => {
    await open([page([order(123)])]);
    await screen.findByText('SHZ-2026-000123');
    expect(screen.getByRole('header', { name: 'Your orders' })).toHaveStyle({
      fontSize: 28,
      fontFamily: fontFamily.bold,
    });
    expect(screen.getByTestId('orders-list').props.contentContainerStyle).toMatchObject({
      paddingTop: 14,
      paddingHorizontal: 16,
      gap: 14,
    });
    // 20 above the pill row, 16 each side and 18 below the photo, each less the 1px line inside.
    expect(screen.getByTestId('order-o123')).toHaveStyle({
      minHeight: 126,
      paddingTop: 19,
      paddingHorizontal: 15,
      paddingBottom: 17,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: lightColors.border,
      backgroundColor: lightColors.card,
    });
    expect(screen.getByText('SHZ-2026-000123')).toHaveStyle({
      fontFamily: fontFamily.mono,
      fontSize: 13,
      color: lightColors.textTertiary,
    });
    const shop = screen.getByText('Kalki Studio');
    expect(shop).toHaveStyle({ fontFamily: fontFamily.semibold, fontSize: 12, color: lightColors.textTertiary });
    expect(shop).not.toHaveStyle({ letterSpacing: 0.2 });
    expect(screen.getByText('2 items · ₹3,549')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 17,
      color: lightColors.textPrimary,
      marginTop: 2,
    });
    expect(screen.getByText('Today · Cash on delivery')).toHaveStyle({
      fontFamily: fontFamily.regular,
      fontSize: 14,
      color: lightColors.textTertiary,
      marginTop: 1,
    });
    expect(screen.getByText(glyph(Ionicons.glyphMap['chevron-forward']), HIDDEN)).toHaveStyle({
      fontSize: 20,
      color: lightColors.textPrimary,
    });
  });

  it.each([
    ['PLACED', 'Placed', lightColors.surface, lightColors.textPrimary, 'time-outline'],
    ['CONFIRMED', 'Confirmed', lightColors.surface, lightColors.textPrimary, 'checkmark'],
    ['SHIPPED', 'Shipped', lightColors.shippedSoft, lightColors.shippedText, 'cube-outline'],
    ['DELIVERED', 'Delivered', lightColors.brandSoft, lightColors.textBrand, 'checkmark'],
    ['CANCELLED', 'Cancelled', lightColors.surface, lightColors.textPrimary, 'close'],
    ['RETURN_REQUESTED', 'Return requested', lightColors.returnSoft, lightColors.returnText, 'return-up-back-outline'],
    ['RETURNED', 'Returned', lightColors.returnSoft, lightColors.returnText, 'return-up-back-outline'],
    ['REFUNDED', 'Refunded', lightColors.returnSoft, lightColors.returnText, 'return-up-back-outline'],
  ] as const)("draws a %s order's pill as the kit does", async (status, label, fill, ink, icon) => {
    await open([page([order(123, { status })])]);
    const pill = await screen.findByTestId('order-o123-status');
    expect(pill).toHaveStyle({ backgroundColor: fill, minHeight: 22, borderRadius: 11 });
    expect(within(pill).getByText(label)).toHaveStyle({ color: ink, fontSize: 13, fontFamily: fontFamily.semibold });
    expect(within(pill).getByText(glyph(Ionicons.glyphMap[icon]), HIDDEN)).toHaveStyle({ fontSize: 13, color: ink });
  });

  it('opens an order, and goes back to Profile', async () => {
    await open([page([order(123)])]);
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Order SHZ-2026-000123 from Kalki Studio, Placed' }),
    );
    expect(handlers.onOpen).toHaveBeenCalledWith('o123');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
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

  it('can load the older orders again after coming back takes a fully loaded list back to its first page', async () => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    const older = page([order(100)], 'c181');
    const answers = heldAnswers([page(first), older, page(first), page([], 'c100'), older], []);
    const { comeBack } = await open(answers);
    await screen.findByText('SHZ-2026-000200');
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await waitFor(() => expect(screen.queryByTestId('orders-more')).toBeNull());

    answers.hold('Orders');
    await comeBack();
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await act(async () => answers.release());
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.getByTestId('orders-list').props.data).toHaveLength(ORDERS_PAGE);
    expect(screen.getByTestId('orders-more')).toBeTruthy();
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await waitFor(() => expect(screen.getByTestId('orders-list').props.data).toHaveLength(ORDERS_PAGE + 1));
  });

  it('loads the next page once the refresh has answered, when the end was reached before it did', async () => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    // A new order pushes the first page's last one onto the second page.
    const refreshed = [order(201), ...first.slice(0, -1)];
    const answers = heldAnswers(
      [page(first), page(refreshed), page([order(100)], 'c181'), page([order(181), order(100)], 'c182')],
      [],
    );
    const { comeBack } = await open(answers);
    await screen.findByText('SHZ-2026-000200');
    answers.hold('Orders');
    await comeBack();
    // FlatList says this once for a length of list: it does not ask again when the answer lands.
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await act(async () => answers.release());
    await waitFor(() =>
      expect(screen.getByTestId('orders-list').props.data.map((row: { id: string }) => row.id)).toEqual(
        [...refreshed, order(181), order(100)].map((row) => row.id),
      ),
    );
    expect(screen.queryByTestId('orders-more')).toBeNull();
  });

  it('leaves no gap when it comes back into view while the next page is on its way', async () => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    const refreshed = [order(201), ...first.slice(0, -1)];
    const answers = heldAnswers(
      [page(first), { ...page([order(100)], 'c181'), delay: 60 }, { ...page(refreshed), delay: 0 }],
      [],
    );
    const { comeBack } = await open(answers);
    await screen.findByText('SHZ-2026-000200');
    answers.hold('Orders');
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await comeBack();
    await act(async () => answers.release());
    await screen.findByText('SHZ-2026-000201');
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.getByTestId('orders-list').props.data).toHaveLength(ORDERS_PAGE);
    expect(screen.getByTestId('orders-more')).toBeTruthy();
  });

  it.each([
    ['a new order', [order(201)]],
    // The page asked for again is then the very one that never answered.
    ['nothing new', []],
  ])('refreshes while a next page never answers, finds %s, and loads the older orders', async (_what, placed) => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    const refreshed = [...placed, ...first].slice(0, ORDERS_PAGE);
    const older = [...first.slice(ORDERS_PAGE - placed.length), order(100)];
    const { comeBack } = await open([
      page(first),
      unanswered('c181'),
      page(refreshed),
      page(older, refreshed.at(-1)!.cursor),
    ]);
    await screen.findByText('SHZ-2026-000200');
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await comeBack();
    // As the refreshed list is as long as before, FlatList does not say again that its end was reached.
    await waitFor(() =>
      expect(screen.getByTestId('orders-list').props.data.map((row: { id: string }) => row.id)).toEqual(
        [...refreshed, ...older].map((row) => row.id),
      ),
    );
    expect(screen.queryByTestId('orders-more')).toBeNull();
  });

  it('keeps the page asked for after a refresh when the one from before it answers first', async () => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    const refreshed = [order(201), ...first.slice(0, -1)];
    const { comeBack } = await open([
      page(first),
      { ...page([order(100)], 'c181'), delay: 150 },
      { ...page(refreshed), delay: 0 },
      { ...page([order(181), order(100)], 'c182'), delay: 300 },
    ]);
    await screen.findByText('SHZ-2026-000200');
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await comeBack();
    await waitFor(() =>
      expect(screen.getByTestId('orders-list').props.data.map((row: { id: string }) => row.id)).toEqual(
        [...refreshed, order(181), order(100)].map((row) => row.id),
      ),
    );
  });

  it('asks only once more for a next page the refresh overtook, even when that fails', async () => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    const again = jest.fn(() => 0);
    const { comeBack } = await open([
      page(first),
      unanswered('c181'),
      page(first),
      {
        request: unanswered('c181').request,
        error: new Error('Network request failed'),
        delay: again,
        maxUsageCount: 5,
      },
    ]);
    await screen.findByText('SHZ-2026-000200');
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await comeBack();
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(again).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('orders-list').props.data).toHaveLength(ORDERS_PAGE);
    expect(screen.getByTestId('orders-more')).toBeTruthy();
  });

  it('still knows the whole list is loaded after a refresh that failed', async () => {
    const first = Array.from({ length: ORDERS_PAGE }, (_, index) => order(200 - index));
    const { comeBack } = await open([
      page(first),
      page([order(100)], 'c181'),
      { request: page([]).request, error: new Error('Network request failed') },
    ]);
    await screen.findByText('SHZ-2026-000200');
    await fireEvent(screen.getByTestId('orders-list'), 'endReached');
    await waitFor(() => expect(screen.queryByTestId('orders-more')).toBeNull());
    await comeBack();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.queryByTestId('orders-more')).toBeNull();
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

/** Every status in one full page, so one dark render shows every pill and the spinner for more. */
const EVERY_STATUS = [
  order(1),
  order(2, { status: 'CONFIRMED' }),
  order(3, { status: 'SHIPPED' }),
  order(4, { status: 'DELIVERED' }),
  order(5, { status: 'CANCELLED' }),
  order(6, { status: 'RETURN_REQUESTED' }),
  order(7, { status: 'RETURNED' }),
  order(8, { status: 'REFUNDED' }),
  ...Array.from({ length: ORDERS_PAGE - 8 }, (_, index) => order(9 + index)),
];

/** The list with its orders in, drawn in `scheme`; the tree is taken, then the screen unmounted. */
async function drawnTree(scheme: ColorScheme): Promise<HostTree> {
  const { view } = await open([page(EVERY_STATUS)], scheme);
  await screen.findByText('SHZ-2026-000001');
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

describe('Your orders in dark (S-35)', () => {
  it('draws the page, the cards, the text and the pills in the dark colours', async () => {
    const { view } = await open([page(EVERY_STATUS)], 'dark');
    await screen.findByText('SHZ-2026-000001');
    expect(styleOf(view.toJSON() as HostNode)).toMatchObject({ backgroundColor: '#0E0B09' });
    expect(screen.getByTestId('order-o1')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#2E2622' });
    expect(screen.getByRole('header', { name: 'Your orders' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('SHZ-2026-000001')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getAllByText('Kalki Studio')[0]).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getAllByText('2 items · ₹3,549')[0]).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getAllByText('Today · Cash on delivery')[0]).toHaveStyle({ color: '#B5AA9C' });
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8]) {
      expect(screen.getByTestId(`order-o${n}-status`)).toHaveStyle({ backgroundColor: '#241D19' });
    }
    const shipped = screen.getByTestId('order-o3-status');
    expect(within(shipped).getByText('Shipped')).toHaveStyle({ color: '#9CC3E6' });
    expect(within(shipped).getByText(glyph(Ionicons.glyphMap['cube-outline']), HIDDEN)).toHaveStyle({
      color: '#9CC3E6',
    });
    expect(within(screen.getByTestId('order-o1-status')).getByText('Placed')).toHaveStyle({ color: '#FFFCE3' });
    // The return tones: the dark rust label on the pill fill.
    expect(within(screen.getByTestId('order-o6-status')).getByText('Return requested')).toHaveStyle({
      color: '#FFB08A',
    });
    expect(screen.getByTestId('orders-more')).toHaveProp('color', '#B5AA9C');
  });

  it('draws no light-only colour, and changes every colour the design changes', async () => {
    const light = await drawnTree('light');
    const dark = await drawnTree('dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });

  it('draws the loading card in the dark surface', async () => {
    const answers = heldAnswers([page([order(1)])]);
    await open(answers, 'dark');
    expect(screen.getByTestId('orders-loading')).toHaveStyle({ backgroundColor: '#241D19' });
    expect(findLightOnlyColours(screen.toJSON() as HostTree)).toEqual([]);
    await act(async () => answers.release());
  });
});
