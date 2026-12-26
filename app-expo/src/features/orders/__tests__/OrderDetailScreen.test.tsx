import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { Alert, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { fontFamily, type ColorScheme } from '../../../ui';
import { ORDER, ORDER_CANCEL, type OrderDetail } from '../api/order';
import type { ReturnablePiece } from '../domain/returns';
import { OrderDetailScreen, ReturnLine } from '../screens/OrderDetailScreen';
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
    deliveryAddress: {
      __typename: 'CheckoutAddress',
      recipientName: 'Riya Shah',
      line1: '12 Satellite Road',
      line2: '',
      city: 'Ahmedabad',
      pincode: '380015',
    },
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

const delivered = [
  { __typename: 'StatusStep', status: 'PLACED', at: today },
  { __typename: 'StatusStep', status: 'CONFIRMED', at: today },
  { __typename: 'StatusStep', status: 'SHIPPED', at: today },
  { __typename: 'StatusStep', status: 'DELIVERED', at: today },
];

/** Icons are hidden from screen readers, so queries for them must look at hidden elements too. */
const HIDDEN = { includeHiddenElements: true };

const handlers = { onBack: jest.fn(), onHelp: jest.fn(), onReturn: jest.fn() };
const open = (mocks: MockedResponse[] | HeldAnswers, props: Partial<typeof handlers> = {}, scheme?: ColorScheme) => {
  const ui = (
    <MockedProvider {...answersFrom(mocks)} cache={createCache()}>
      <OrderDetailScreen orderId="o31" {...handlers} {...props} />
    </MockedProvider>
  );
  return scheme ? renderInScheme(ui, scheme) : render(ui);
};

/** Presses a button of the native confirmation the screen opened. */
async function answerAlert(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  await act(async () => {
    buttons.find((button) => button.text === text)?.onPress?.();
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

describe('Order details', () => {
  it('shows the order as designed: status, timeline, pieces, total and how it is paid', async () => {
    const answers = heldAnswers([answer(order())]);
    await open(answers);
    expect(screen.getByTestId('order-loading')).toBeTruthy();
    await act(async () => answers.release());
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
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('draws the header, number row, timeline and pieces as in S-36', async () => {
    await open([answer(order())]);
    const number = await screen.findByText('SHZ-2026-000031');
    expect(screen.getByRole('header', { name: 'Order details' })).toHaveStyle({
      fontSize: 26,
      fontFamily: fontFamily.bold,
    });
    expect(number).toHaveStyle({ fontFamily: fontFamily.mono, fontSize: 13, color: lightColors.textTertiary });

    // Rows 37 apart: 20-high lines with 17 between, the first dot's centre 30 below the card's top.
    const timeline = screen.getByTestId('order-timeline');
    expect(timeline).toHaveStyle({
      marginTop: 10,
      paddingTop: 19,
      paddingBottom: 10,
      paddingLeft: 17,
      paddingHorizontal: 15,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: lightColors.border,
      backgroundColor: lightColors.card,
    });
    expect(within(timeline).getByText('Placed')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 15,
      color: lightColors.textPrimary,
    });
    expect(within(timeline).getByText('Today')).toHaveStyle({
      fontFamily: fontFamily.regular,
      fontSize: 14,
      color: lightColors.textTertiary,
    });
    expect(within(timeline).getByText('Shipped')).toHaveStyle({ color: lightColors.textSecondary });

    const items = screen.getByTestId('order-items');
    expect(items).toHaveStyle({ marginTop: 14, paddingTop: 19, paddingBottom: 21, borderRadius: 12 });
    expect(within(items).getByText('Kalki Studio · 3 items')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 12,
      color: lightColors.textTertiary,
    });
    expect(within(items).getByText('Silk Lehenga 50')).toHaveStyle({ fontFamily: fontFamily.semibold, fontSize: 15 });
    expect(within(items).getByText('XL × 1')).toHaveStyle({
      fontFamily: fontFamily.regular,
      fontSize: 13,
      color: lightColors.textTertiary,
    });
    expect(within(items).getByText('₹2,699')).toHaveStyle({ fontFamily: fontFamily.semibold, fontSize: 15 });
    expect(within(items).getByText('Pay by cash on delivery')).toHaveStyle({
      fontFamily: fontFamily.regular,
      fontSize: 15,
      color: lightColors.textSecondary,
    });
    expect(within(items).getByText('₹6,098')).toHaveStyle({
      fontFamily: fontFamily.bold,
      fontSize: 20,
      color: lightColors.textPrimary,
    });
  });

  it('shows where the order goes under the pieces, with no card, as in S-36', async () => {
    await open([answer(order())]);
    const address = await screen.findByTestId('order-address');
    expect(address).toHaveStyle({ flexDirection: 'row', gap: 12, marginTop: 18 });
    expect(within(address).getByTestId('icon-pin', HIDDEN)).toHaveStyle({ width: 18, height: 18 });
    expect(within(address).getByText('Riya Shah')).toHaveStyle({ fontFamily: fontFamily.semibold, fontSize: 15 });
    expect(within(address).getByText('12 Satellite Road, Ahmedabad 380015')).toHaveStyle({
      fontFamily: fontFamily.regular,
      fontSize: 15,
      color: lightColors.textSecondary,
    });
  });

  it('leaves the address out when the order no longer has one', async () => {
    await open([answer(order({ deliveryAddress: null }))]);
    await screen.findByText('SHZ-2026-000031');
    expect(screen.queryByTestId('order-address')).toBeNull();
  });

  it.each([
    ['PLACED', 'Placed', lightColors.surface, lightColors.textPrimary, 'clock'],
    ['CONFIRMED', 'Confirmed', lightColors.surface, lightColors.textPrimary, 'check'],
    ['SHIPPED', 'Shipped', lightColors.shippedSoft, lightColors.shippedText, 'box'],
    ['DELIVERED', 'Delivered', lightColors.brandSoft, lightColors.textBrand, 'check'],
    ['CANCELLED', 'Cancelled', lightColors.surface, lightColors.textPrimary, 'x'],
    ['RETURN_REQUESTED', 'Return requested', lightColors.returnSoft, lightColors.returnText, 'returns'],
    ['RETURNED', 'Returned', lightColors.returnSoft, lightColors.returnText, 'returns'],
    ['REFUNDED', 'Refunded', lightColors.returnSoft, lightColors.returnText, 'returns'],
  ] as const)("draws a %s order's pill as the kit does", async (status, label, fill, ink, icon) => {
    await open([answer(order({ status }))]);
    const pill = await screen.findByTestId('order-status');
    expect(pill).toHaveStyle({ backgroundColor: fill, minHeight: 22, borderRadius: 11 });
    expect(within(pill).getByText(label)).toHaveStyle({ color: ink, fontSize: 13, fontFamily: fontFamily.semibold });
    expect(within(pill).getByTestId(`icon-${icon}`, HIDDEN)).toHaveStyle({ width: 13, height: 13, tintColor: ink });
  });

  it('runs the navy line from the first dot to the last one done (#143A5E in light)', async () => {
    await open([
      answer(
        order({
          status: 'CONFIRMED',
          history: [
            { __typename: 'StatusStep', status: 'PLACED', at: today },
            { __typename: 'StatusStep', status: 'CONFIRMED', at: today },
          ],
        }),
      ),
    ]);
    await screen.findByText('SHZ-2026-000031');
    expect(screen.getByTestId('order-step-dot-0')).toHaveStyle({
      width: 12,
      height: 12,
      backgroundColor: lightColors.brand,
    });
    expect(screen.getByTestId('order-step-dot-1')).toHaveStyle({ backgroundColor: lightColors.brand });
    expect(screen.getByTestId('order-step-dot-2')).toHaveStyle({
      borderColor: lightColors.borderControl,
      borderWidth: 2,
    });
    expect(screen.getByTestId('order-step-line-0')).toHaveStyle({
      width: 2,
      top: 10,
      bottom: -10,
      backgroundColor: lightColors.brand,
    });
    expect(screen.queryByTestId('order-step-line-1')).toBeNull();
    expect(screen.queryByTestId('order-step-line-2')).toBeNull();
  });

  it('joins every dot once delivered, and draws no line while only placed', async () => {
    const view = await open([answer(order({ status: 'DELIVERED', history: delivered }))]);
    await screen.findByText('SHZ-2026-000031');
    expect(screen.getByTestId('order-step-line-0')).toBeTruthy();
    expect(screen.getByTestId('order-step-line-1')).toBeTruthy();
    expect(screen.getByTestId('order-step-line-2')).toBeTruthy();
    expect(screen.queryByTestId('order-step-line-3')).toBeNull();
    await view.unmount();

    await open([answer(order())]);
    await screen.findByText('SHZ-2026-000031');
    expect(screen.queryByTestId('order-step-line-0')).toBeNull();
  });

  it.each(['PLACED', 'CONFIRMED'])(
    'keeps Cancel order for a %s order, 52 high where Return items is drawn',
    async (status) => {
      await open([answer(order({ status }))]);
      expect(await screen.findByRole('button', { name: 'Cancel order' })).toHaveStyle({
        minHeight: 52,
        borderRadius: 12,
        borderColor: lightColors.borderButton,
      });
    },
  );

  it('offers Return items on a delivered order, outlined and 52 high, and opens it', async () => {
    await open([answer(order({ status: 'DELIVERED', history: delivered }))]);
    const returnItems = await screen.findByRole('button', { name: 'Return items' });
    expect(returnItems).toHaveStyle({
      minHeight: 52,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: lightColors.borderButton,
      backgroundColor: lightColors.card,
    });
    expect(within(returnItems).getByText('Return items')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 16,
      color: lightColors.textPrimary,
    });
    // The design's rotate arrow, 18.
    expect(within(returnItems).getByTestId('icon-returns', HIDDEN)).toHaveStyle({ width: 18, height: 18 });
    // Help stays under it.
    expect(screen.getByRole('button', { name: 'Get help with this order' })).toBeTruthy();
    await fireEvent.press(returnItems);
    expect(handlers.onReturn).toHaveBeenCalledTimes(1);
  });

  it.each(['PLACED', 'CONFIRMED', 'SHIPPED', 'CANCELLED', 'RETURN_REQUESTED', 'RETURNED', 'REFUNDED'])(
    'offers no Return items for a %s order',
    async (status) => {
      await open([answer(order({ status }))]);
      await screen.findByText('SHZ-2026-000031');
      expect(screen.queryByRole('button', { name: 'Return items' })).toBeNull();
      expect(screen.getByRole('button', { name: 'Get help with this order' })).toBeTruthy();
    },
  );

  it('offers no Return items when the route gives no way to open it', async () => {
    await open([answer(order({ status: 'DELIVERED', history: delivered }))], { onReturn: undefined });
    await screen.findByText('SHZ-2026-000031');
    expect(screen.queryByRole('button', { name: 'Return items' })).toBeNull();
  });

  it("shows no piece's return line while Core does not say which can go back", async () => {
    await open([answer(order({ status: 'DELIVERED', history: delivered }))]);
    await screen.findByText('SHZ-2026-000031');
    expect(screen.queryByText(/^Returnable until/)).toBeNull();
    expect(screen.queryByText('No returns on this item')).toBeNull();
  });

  it('offers help as a centred 15/600 link with a 44 box and a 48 touch target', async () => {
    await open([answer(order({ status: 'DELIVERED', history: delivered }))]);
    const help = await screen.findByRole('button', { name: 'Get help with this order' });
    expect(help).toHaveStyle({ minHeight: 44, alignItems: 'center' });
    expect(help.props.hitSlop).toEqual({ top: 2, bottom: 2 });
    expect(within(help).getByText('Get help with this order')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 15,
      color: lightColors.textPrimary,
    });
    await fireEvent.press(help);
    expect(handlers.onHelp).toHaveBeenCalled();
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
    await answerAlert('Cancel order');
    expect(await screen.findByText('Order cancelled')).toBeTruthy();
    expect(screen.getAllByText('Cancelled').length).toBeGreaterThan(0);
    expect(screen.getByText('Cancelled, nothing to pay')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
  });

  it('keeps the order when Keep order is chosen', async () => {
    const cancelCalled = jest.fn(() => ({ data: { orderCancel: cancelled } }));
    await open([answer(order()), { request: { query: ORDER_CANCEL, variables: { id: 'o31' } }, result: cancelCalled }]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel order' }));
    await answerAlert('Keep order');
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
    await answerAlert('Cancel order');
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
    await answerAlert('Cancel order');
    expect(
      await screen.findByText('Could not reach Shazlo. The status above is how the order stands now.'),
    ).toBeTruthy();
    await waitFor(() => expect(again).toHaveBeenCalled());
    expect(screen.queryByText('Order cancelled')).toBeNull();
  });

  it('offers no cancel once it is on its way, and says paid once delivered', async () => {
    await open([answer(order({ status: 'DELIVERED', history: delivered }))]);
    expect(await screen.findByText('Paid by cash on delivery')).toBeTruthy();
    expect(screen.getAllByText('Today')).toHaveLength(4);
    expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull();
  });

  it('offers no Return items beside Cancel order while it can still be cancelled', async () => {
    await open([answer(order({ status: 'CONFIRMED' }))]);
    expect(await screen.findByRole('button', { name: 'Cancel order' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Return items' })).toBeNull();
  });

  it('says so when the order cannot be found', async () => {
    await open([answer(null)]);
    expect(await screen.findByText('This order could not be found.')).toBeTruthy();
  });
});

const CONFIRMED = order({
  status: 'CONFIRMED',
  history: [
    { __typename: 'StatusStep', status: 'PLACED', at: today },
    { __typename: 'StatusStep', status: 'CONFIRMED', at: today },
  ],
});
const DELIVERED = order({ status: 'DELIVERED', history: delivered });

/** The order drawn in `scheme` once it is in; the tree is taken, then the screen unmounted. */
async function drawnTree(value: object, scheme: ColorScheme): Promise<HostTree> {
  const view = await open([answer(value)], {}, scheme);
  await screen.findByText('SHZ-2026-000031');
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

/** A piece as Core will send it once it says which pieces can go back (core-asks P1 #3). */
const piece = (returnable: boolean): OrderDetail['items'][number] & ReturnablePiece => ({
  ...(order().items[0] as OrderDetail['items'][number]),
  returnable,
  returnableUntil: returnable ? new Date(2026, 10, 21).toISOString() : null,
});

describe('Order details in dark (S-36)', () => {
  it('draws the cards, the amber timeline and the text in the dark colours', async () => {
    const view = await open([answer(CONFIRMED)], {}, 'dark');
    await screen.findByText('SHZ-2026-000031');
    expect(styleOf(view.toJSON() as HostNode)).toMatchObject({ backgroundColor: '#0E0B09' });
    const timeline = screen.getByTestId('order-timeline');
    const items = screen.getByTestId('order-items');
    for (const card of [timeline, items]) {
      expect(card).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#2E2622' });
    }
    // "Timeline dots and line #FAB62A (not navy)"; a dot not yet reached is a #4A3F37 ring on the card.
    expect(screen.getByTestId('order-step-dot-0')).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByTestId('order-step-dot-1')).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByTestId('order-step-line-0')).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByTestId('order-step-dot-2')).toHaveStyle({ borderColor: '#4A3F37', backgroundColor: '#1A1512' });
    expect(screen.getByRole('header', { name: 'Order details' })).toHaveStyle({ color: '#FFFCE3' });
    expect(within(timeline).getByText('Placed')).toHaveStyle({ color: '#FFFCE3' });
    expect(within(timeline).getAllByText('Today')[0]).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('SHZ-2026-000031')).toHaveStyle({ color: '#B5AA9C' });
    expect(within(items).getByText('Kalki Studio · 3 items')).toHaveStyle({ color: '#B5AA9C' });
    expect(within(items).getByText('Silk Lehenga 50')).toHaveStyle({ color: '#FFFCE3' });
    expect(within(items).getByText('XL × 1')).toHaveStyle({ color: '#B5AA9C' });
    expect(within(items).getByText('Pay by cash on delivery')).toHaveStyle({ color: '#D9CFC2' });
    expect(within(items).getByText('₹6,098')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByTestId('order-status')).toHaveStyle({ backgroundColor: '#241D19' });
  });

  it('draws Return items on the card colour with a #4A3F37 line, and Get help in paper', async () => {
    await open([answer(DELIVERED)], {}, 'dark');
    const returnItems = await screen.findByRole('button', { name: 'Return items' });
    expect(returnItems).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(within(returnItems).getByText('Return items')).toHaveStyle({ color: '#FFFCE3' });
    expect(within(screen.getByRole('button', { name: 'Get help with this order' })).getByText(/Get help/)).toHaveStyle({
      color: '#FFFCE3',
    });
    // Every step done: every dot and line amber.
    for (const index of [0, 1, 2, 3]) {
      expect(screen.getByTestId(`order-step-dot-${index}`)).toHaveStyle({ backgroundColor: '#FAB62A' });
    }
  });

  it('draws the toast in paper on the dark toast', async () => {
    await open(
      [
        answer(order()),
        { request: { query: ORDER_CANCEL, variables: { id: 'o31' } }, result: { data: { orderCancel: cancelled } } },
      ],
      {},
      'dark',
    );
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel order' }));
    await answerAlert('Cancel order');
    const toast = await screen.findByText('Order cancelled');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(toast.parent).toHaveStyle({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });
    expect(findLightOnlyColours(screen.toJSON() as HostTree)).toEqual([]);
  });

  it('keeps the light toast: white on ink', async () => {
    await open([
      answer(order()),
      { request: { query: ORDER_CANCEL, variables: { id: 'o31' } }, result: { data: { orderCancel: cancelled } } },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Cancel order' }));
    await answerAlert('Cancel order');
    const toast = await screen.findByText('Order cancelled');
    expect(toast).toHaveStyle({ color: lightColors.toastText });
    expect(toast.parent).toHaveStyle({ backgroundColor: lightColors.toast });
  });

  it.each([
    ['one still to come', CONFIRMED],
    ['a delivered one', DELIVERED],
  ])('draws no light-only colour on %s, and changes every colour the design changes', async (_, value) => {
    const light = await drawnTree(value, 'light');
    const dark = await drawnTree(value, 'dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });

  it("draws a piece's return line: Returnable until navy in light and paper in dark, No returns grey", async () => {
    await renderInScheme(<ReturnLine item={piece(true)} />, 'light');
    expect(screen.getByText(/^Returnable until/)).toHaveStyle({ color: '#143A5E' });
    await renderInScheme(<ReturnLine item={piece(true)} />, 'dark');
    expect(screen.getByText(/^Returnable until/)).toHaveStyle({ color: '#FFFCE3' });
    await renderInScheme(<ReturnLine item={piece(false)} />, 'light');
    expect(screen.getByText('No returns on this item')).toHaveStyle({ color: lightColors.textTertiary });
    await renderInScheme(<ReturnLine item={piece(false)} />, 'dark');
    expect(screen.getByText('No returns on this item')).toHaveStyle({ color: '#B5AA9C' });
  });
});
