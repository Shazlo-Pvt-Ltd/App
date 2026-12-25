import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { View } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { fontFamily, type ColorScheme } from '../../../ui';
import { ORDER } from '../api/order';
import { RETURN_REQUEST } from '../api/returnRequest';
import { ReturnItemsScreen } from '../screens/ReturnItemsScreen';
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

const at = '2026-11-14T10:00:00Z';

const delivered = [
  { __typename: 'StatusStep', status: 'PLACED', at },
  { __typename: 'StatusStep', status: 'CONFIRMED', at },
  { __typename: 'StatusStep', status: 'SHIPPED', at },
  { __typename: 'StatusStep', status: 'DELIVERED', at },
];

const requested = [...delivered, { __typename: 'StatusStep', status: 'RETURN_REQUESTED', at }];

const SHORTS = {
  __typename: 'OrderItem',
  id: 'i1',
  title: 'Denim Boyfriend Shorts',
  size: 'M',
  imageUrl: 'https://img.example/shorts.jpg',
  unitPricePaise: 99_900,
  quantity: 1,
};
const KURTA = {
  __typename: 'OrderItem',
  id: 'i2',
  title: 'Ajrakh Block-Print Kurta',
  size: 'L',
  imageUrl: null,
  unitPricePaise: 255_000,
  quantity: 1,
};
const DUPATTA = {
  __typename: 'OrderItem',
  id: 'i3',
  title: 'Cotton Mul Dupatta',
  size: null,
  imageUrl: null,
  unitPricePaise: 37_400,
  quantity: 2,
};

function order(overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Order',
    id: 'o41',
    number: 'SHZ-2026-000041',
    status: 'DELIVERED',
    paymentMethod: 'COD',
    totalPaise: 429_700,
    placedAt: at,
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Kalki Studio' },
    items: [SHORTS, KURTA, DUPATTA],
    history: delivered,
    deliveryAddress: null,
    ...overrides,
  };
}

const answer = (value: object | null): MockedResponse => ({
  request: { query: ORDER, variables: { id: 'o41' } },
  result: { data: { order: value } },
});

function request(itemIds: string[], reason: string, response: Partial<MockedResponse>): MockedResponse {
  return { request: { query: RETURN_REQUEST, variables: { orderId: 'o41', itemIds, reason } }, ...response };
}

const accepted = {
  result: {
    data: { returnRequest: { __typename: 'Order', id: 'o41', status: 'RETURN_REQUESTED', history: requested } },
  },
};

const refusedWith = (code: string, extra: object = {}) => ({
  result: { errors: [{ message: 'refused', extensions: { code, extra } }] },
});

const handlers = { onBack: jest.fn(), onDone: jest.fn() };
const open = (mocks: MockedResponse[] | HeldAnswers, scheme?: ColorScheme) => {
  const ui = (
    <MockedProvider {...answersFrom(mocks)} cache={createCache()}>
      <ReturnItemsScreen orderId="o41" {...handlers} />
    </MockedProvider>
  );
  return scheme ? renderInScheme(ui, scheme) : render(ui);
};

const piece = (name: string) => screen.getByRole('checkbox', { name });
const SHORTS_ROW = 'Denim Boyfriend Shorts, M × 1, ₹999';
const KURTA_ROW = 'Ajrakh Block-Print Kurta, L × 1, ₹2,550';
const DUPATTA_ROW = 'Cotton Mul Dupatta, × 2, ₹748';
const requestButton = () => screen.getByRole('button', { name: /^Request return/ });

beforeEach(() => {
  jest.clearAllMocks();
});

describe('Return items', () => {
  it('lists every piece with its size, quantity and line price, with nothing ticked', async () => {
    const answers = heldAnswers([answer(order())]);
    await open(answers);
    expect(screen.getByTestId('return-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('Denim Boyfriend Shorts')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Return items' })).toHaveStyle({
      fontSize: 26,
      fontFamily: fontFamily.bold,
    });
    expect(screen.getByText('Choose what to send back.')).toHaveStyle({
      fontSize: 15,
      lineHeight: 21,
      color: lightColors.textSecondary,
    });
    expect(screen.getByText('M × 1')).toBeTruthy();
    expect(screen.getByText('₹999')).toBeTruthy();
    expect(screen.getByText('Ajrakh Block-Print Kurta')).toBeTruthy();
    expect(screen.getByText('L × 1')).toBeTruthy();
    expect(screen.getByText('₹2,550')).toBeTruthy();
    expect(screen.getByText('Cotton Mul Dupatta')).toBeTruthy();
    expect(screen.getByText('× 2')).toBeTruthy();
    expect(screen.getByText('₹748')).toBeTruthy();
    for (const name of [SHORTS_ROW, KURTA_ROW, DUPATTA_ROW]) expect(piece(name)).not.toBeChecked();
    // No reason is chosen for the person.
    for (const name of ['It does not fit', 'Not as pictured', 'Damaged or faulty', 'Changed my mind']) {
      expect(screen.getByRole('radio', { name })).not.toBeChecked();
    }
    expect(screen.getByRole('header', { name: 'Why are you returning it?' })).toBeTruthy();
    expect(requestButton()).toHaveTextContent('Request return');
    expect(requestButton()).toBeDisabled();
    expect(screen.getByText('The shop will confirm and arrange a pickup.')).toBeTruthy();
    // No refusal notes before Core refuses anything.
    expect(screen.queryByTestId('return-notes')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('draws the rows, reasons and button as in S-37', async () => {
    await open([answer(order())]);
    await screen.findByText('Denim Boyfriend Shorts');
    // Each row is one checkbox, 74 high, so its touch target never stops at the box.
    expect(piece(SHORTS_ROW)).toHaveStyle({ minHeight: 74, paddingHorizontal: 16 });
    expect(within(piece(SHORTS_ROW)).getByText('Denim Boyfriend Shorts')).toHaveStyle({
      fontFamily: fontFamily.semibold,
      fontSize: 15,
    });
    expect(within(piece(SHORTS_ROW)).getByText('M × 1')).toHaveStyle({ fontSize: 13, color: lightColors.textTertiary });
    expect(within(piece(SHORTS_ROW)).getByText('₹999')).toHaveStyle({ fontFamily: fontFamily.semibold, fontSize: 15 });
    expect(screen.getByRole('header', { name: 'Why are you returning it?' })).toHaveStyle({
      fontSize: 19,
      fontFamily: fontFamily.bold,
    });
    // The design's 44 pitch is raised to the 48 touch minimum.
    expect(screen.getByRole('radio', { name: 'It does not fit' })).toHaveStyle({ minHeight: 48 });
    expect(requestButton()).toHaveStyle({ minHeight: 54, borderRadius: 12, backgroundColor: lightColors.brand });
    expect(screen.getByText('The shop will confirm and arrange a pickup.')).toHaveStyle({
      fontSize: 13,
      color: lightColors.textTertiary,
      textAlign: 'center',
    });
  });

  it('says an order takes one return, when it has pieces to choose between', async () => {
    const once =
      'Tick everything you want to send back now. Once the shop accepts a return, the other pieces in this order cannot be returned.';
    const several = await open([answer(order())]);
    expect(await screen.findByText(once)).toBeTruthy();
    await several.unmount();
    await open([answer(order({ items: [SHORTS] }))]);
    await screen.findByRole('checkbox', { name: SHORTS_ROW });
    expect(screen.queryByText(once)).toBeNull();
  });

  it('starts a one-piece order ticked', async () => {
    await open([answer(order({ items: [SHORTS] }))]);
    await screen.findByText('Denim Boyfriend Shorts');
    expect(piece(SHORTS_ROW)).toBeChecked();
    expect(requestButton()).toHaveTextContent('Request return · 1 item');
    // Still waiting for a reason.
    expect(requestButton()).toBeDisabled();
    await fireEvent.press(screen.getByRole('radio', { name: 'Changed my mind' }));
    expect(requestButton()).toBeEnabled();
  });

  it('counts the ticked pieces in the button, and enables it only with a reason', async () => {
    await open([answer(order())]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(piece(SHORTS_ROW));
    expect(piece(SHORTS_ROW)).toBeChecked();
    expect(requestButton()).toHaveTextContent('Request return · 1 item');
    expect(requestButton()).toBeDisabled();
    await fireEvent.press(piece(KURTA_ROW));
    expect(requestButton()).toHaveTextContent('Request return · 2 items');
    expect(requestButton()).toBeDisabled();
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    expect(screen.getByRole('radio', { name: 'It does not fit' })).toBeChecked();
    expect(requestButton()).toBeEnabled();
    // Unticking everything disables it again.
    await fireEvent.press(piece(SHORTS_ROW));
    await fireEvent.press(piece(KURTA_ROW));
    expect(requestButton()).toHaveTextContent('Request return');
    expect(requestButton()).toBeDisabled();
  });

  it("sends the ticked pieces with the reason's English label, then closes", async () => {
    const sent = jest.fn(() => accepted.result);
    await open([answer(order()), request(['i1', 'i2'], 'It does not fit', { result: sent })]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(piece(KURTA_ROW));
    await fireEvent.press(piece(SHORTS_ROW));
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    await waitFor(() => expect(handlers.onDone).toHaveBeenCalledTimes(1));
    expect(sent).toHaveBeenCalledTimes(1);
    // Core's answer moved the order to Return requested; the form does not flash the closed state.
    expect(screen.queryByText('A return is already open for this order.')).toBeNull();
  });

  it('does not lead back a second time when the person left before the answer came', async () => {
    const sent = jest.fn(() => accepted.result);
    // Core's answer waits until the person has left.
    const answers = heldAnswers(
      [answer(order({ items: [SHORTS] })), request(['i1'], 'It does not fit', { result: sent })],
      ['ReturnRequest'],
    );
    const cache = createCache();
    const view = await render(
      <MockedProvider link={answers.link} cache={cache}>
        <ReturnItemsScreen orderId="o41" {...handlers} />
      </MockedProvider>,
    );
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    // Back while the request is out: the route has already gone back once.
    await view.rerender(
      <MockedProvider link={answers.link} cache={cache}>
        <View />
      </MockedProvider>,
    );
    await act(async () => answers.release('ReturnRequest'));
    await waitFor(() => expect(sent).toHaveBeenCalledTimes(1));
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(handlers.onDone).not.toHaveBeenCalled();
  });

  it('unticks and locks the pieces Core refuses, and keeps the rest ticked', async () => {
    await open([
      answer(order()),
      request(['i1', 'i2'], 'Damaged or faulty', refusedWith('return_not_allowed', { items: { i2: 'window_closed' } })),
    ]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(piece(SHORTS_ROW));
    await fireEvent.press(piece(KURTA_ROW));
    await fireEvent.press(screen.getByRole('radio', { name: 'Damaged or faulty' }));
    await fireEvent.press(requestButton());

    expect(await screen.findByText('The return window for Ajrakh Block-Print Kurta has closed.')).toHaveStyle({
      fontSize: 13,
      color: lightColors.textTertiary,
    });
    expect(screen.getByText('Some pieces cannot be returned. You can still send the others.')).toBeTruthy();
    expect(piece(KURTA_ROW)).not.toBeChecked();
    expect(piece(KURTA_ROW)).toBeDisabled();
    expect(piece(KURTA_ROW).props.accessibilityHint).toBe('The return window for Ajrakh Block-Print Kurta has closed.');
    expect(piece(SHORTS_ROW)).toBeChecked();
    expect(piece(SHORTS_ROW)).toBeEnabled();
    expect(requestButton()).toHaveTextContent('Request return · 1 item');
    expect(requestButton()).toBeEnabled();
    expect(handlers.onDone).not.toHaveBeenCalled();
  });

  it('says why a piece cannot be returned at all', async () => {
    await open([
      answer(order({ items: [SHORTS, DUPATTA] })),
      request(['i3'], 'Not as pictured', refusedWith('return_not_allowed', { items: { i3: 'not_returnable' } })),
    ]);
    await screen.findByText('Cotton Mul Dupatta');
    await fireEvent.press(piece(DUPATTA_ROW));
    await fireEvent.press(screen.getByRole('radio', { name: 'Not as pictured' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByText('Cotton Mul Dupatta cannot be returned.')).toBeTruthy();
    expect(piece(DUPATTA_ROW)).toBeDisabled();
    // Nothing is ticked now, so the button waits.
    expect(requestButton()).toHaveTextContent('Request return');
    expect(requestButton()).toBeDisabled();
  });

  it('says the order can no longer be returned once every piece is refused', async () => {
    await open([
      answer(order({ items: [SHORTS] })),
      request(['i1'], 'It does not fit', refusedWith('return_not_allowed', { items: { i1: 'window_closed' } })),
    ]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByText('This order can no longer be returned.')).toBeTruthy();
    expect(screen.queryByText('Some pieces cannot be returned. You can still send the others.')).toBeNull();
  });

  it('says so when the order can no longer be returned, and reads it again', async () => {
    const again = jest.fn(() => ({ data: { order: order({ items: [SHORTS], status: 'RETURNED' }) } }));
    const answers = heldAnswers(
      [
        answer(order({ items: [SHORTS] })),
        // As Core sends it: the stored status values (shazlo/orders/returns.py).
        request(
          ['i1'],
          'It does not fit',
          refusedWith('invalid_transition', { from: 'returned', to: 'return_requested' }),
        ),
        { request: { query: ORDER, variables: { id: 'o41' } }, result: again },
      ],
      [],
    );
    await open(answers);
    await screen.findByText('Denim Boyfriend Shorts');
    // The order read again waits until the busy button is checked.
    answers.hold('Order');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByText('This order can no longer be returned.')).toBeTruthy();
    // While the order is read again the button stays busy: a tap then would send nothing.
    expect(requestButton()).toBeBusy();
    expect(requestButton()).toBeDisabled();
    await act(async () => answers.release('Order'));
    await waitFor(() => expect(again).toHaveBeenCalled());
    expect(await screen.findByText('Only a delivered order can be returned.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Request return/ })).toBeNull();
    expect(handlers.onDone).not.toHaveBeenCalled();
  });

  it('after a lost answer and a failed check, takes a resend refused because the return is open as done', async () => {
    const cache = createCache();
    const resent = jest.fn(
      () => refusedWith('invalid_transition', { from: 'return_requested', to: 'return_requested' }).result,
    );
    const mocks: MockedResponse[] = [
      answer(order({ items: [SHORTS] })),
      request(['i1'], 'It does not fit', { error: new Error('Network request failed') }),
      // The check after the lost answer fails too.
      { request: { query: ORDER, variables: { id: 'o41' } }, error: new Error('Network request failed') },
      // The person taps again: Core already has the return.
      request(['i1'], 'It does not fit', { result: resent }),
      answer(order({ items: [SHORTS], status: 'RETURN_REQUESTED', history: requested })),
    ];
    await render(
      <MockedProvider mocks={mocks} cache={cache}>
        <ReturnItemsScreen orderId="o41" {...handlers} />
      </MockedProvider>,
    );
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByText('Could not reach Shazlo. Check your connection and try again.')).toBeTruthy();
    expect(handlers.onDone).not.toHaveBeenCalled();
    await fireEvent.press(requestButton());
    await waitFor(() => expect(handlers.onDone).toHaveBeenCalledTimes(1));
    expect(resent).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('This order can no longer be returned.')).toBeNull();
    expect(screen.queryByText('A return is already open for this order.')).toBeNull();
    // The order was read again, so the order screen it leads back to shows Return requested.
    expect(cache.readQuery({ query: ORDER, variables: { id: 'o41' } })?.order?.status).toBe('RETURN_REQUESTED');
  });

  it('after a lost answer, reads the order: a return that went through closes the screen', async () => {
    const sent = jest.fn(() => {
      throw new Error('never resent');
    });
    await open([
      answer(order({ items: [SHORTS] })),
      request(['i1'], 'It does not fit', { error: new Error('Network request failed') }),
      answer(order({ items: [SHORTS], status: 'RETURN_REQUESTED', history: requested })),
      request(['i1'], 'It does not fit', { result: sent }),
    ]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    await waitFor(() => expect(handlers.onDone).toHaveBeenCalledTimes(1));
    expect(sent).not.toHaveBeenCalled();
    expect(screen.queryByText('Could not reach Shazlo. Check your connection and try again.')).toBeNull();
  });

  it('after a lost answer, an order still delivered says Shazlo could not be reached', async () => {
    await open([
      answer(order({ items: [SHORTS] })),
      request(['i1'], 'It does not fit', { error: new Error('Network request failed') }),
      answer(order({ items: [SHORTS] })),
    ]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByText('Could not reach Shazlo. Check your connection and try again.')).toBeTruthy();
    expect(handlers.onDone).not.toHaveBeenCalled();
    // The form is open again, nothing resent.
    expect(requestButton()).toBeEnabled();
    expect(piece(SHORTS_ROW)).toBeChecked();
  });

  it.each([
    ['validation_error', 'Pick at least one piece and a reason.'],
    ['not_found', 'This order could not be found.'],
    ['rate_limited', 'Too many tries. Wait a minute, then try again.'],
    ['service_unavailable', 'Could not send the return request. Try again.'],
  ])('answers %s with a line above the button', async (code, text) => {
    await open([answer(order({ items: [SHORTS] })), request(['i1'], 'It does not fit', refusedWith(code))]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByText(text)).toHaveStyle({ color: lightColors.danger });
    expect(handlers.onDone).not.toHaveBeenCalled();
  });

  it('says a return is already open for an order with one requested', async () => {
    await open([answer(order({ status: 'RETURN_REQUESTED', history: requested }))]);
    expect(await screen.findByText('A return is already open for this order.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Request return/ })).toBeNull();
    expect(screen.queryByRole('checkbox')).toBeNull();
    const [, back] = screen.getAllByRole('button', { name: 'Back' });
    await fireEvent.press(back!);
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it.each(['SHIPPED', 'RETURNED', 'REFUNDED'])('says a %s order cannot be returned', async (status) => {
    await open([answer(order({ status }))]);
    expect(await screen.findByText('Only a delivered order can be returned.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Request return/ })).toBeNull();
  });

  it('says so when the order cannot be found', async () => {
    await open([answer(null)]);
    expect(await screen.findByText('This order could not be found.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Request return/ })).toBeNull();
  });

  it('offers Try again when the order cannot be loaded', async () => {
    const again = jest.fn(() => ({ data: { order: order() } }));
    await open([
      { request: { query: ORDER, variables: { id: 'o41' } }, error: new Error('Network request failed') },
      { request: { query: ORDER, variables: { id: 'o41' } }, result: again },
    ]);
    expect(await screen.findByText('You are offline. The order shows when you are back online.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Denim Boyfriend Shorts')).toBeTruthy();
    expect(again).toHaveBeenCalled();
  });
});

/** The host nodes of a tree, depth first. */
function hostNodes(tree: HostTree): HostNode[] {
  const roots = tree === null ? [] : Array.isArray(tree) ? tree : [tree];
  return roots.flatMap((node) => [
    node,
    ...hostNodes((node.children ?? []).filter((child): child is HostNode => typeof child !== 'string')),
  ]);
}

/** Ticks the shorts and picks a reason, so the form shows a box on, a box off, a radio on and the live button. */
async function fillIn() {
  await fireEvent.press(piece(SHORTS_ROW));
  await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
}

/** The form drawn in `scheme`, before or after filling it in; the tree is taken, then the screen unmounted. */
async function drawnTree(scheme: ColorScheme, filled: boolean): Promise<HostTree> {
  const view = await open([answer(order())], scheme);
  await screen.findByText('Denim Boyfriend Shorts');
  if (filled) await fillIn();
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

describe('Return items in dark (S-37)', () => {
  it('draws the text, the boxes, the radios, the line and the button in the dark colours', async () => {
    const view = await open([answer(order())], 'dark');
    await screen.findByText('Denim Boyfriend Shorts');
    await fillIn();
    expect(styleOf(view.toJSON() as HostNode)).toMatchObject({ backgroundColor: '#0E0B09' });
    expect(screen.getByRole('header', { name: 'Return items' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('header', { name: 'Why are you returning it?' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Choose what to send back.')).toHaveStyle({ color: '#D9CFC2' });
    expect(within(piece(SHORTS_ROW)).getByText('Denim Boyfriend Shorts')).toHaveStyle({ color: '#FFFCE3' });
    expect(within(piece(SHORTS_ROW)).getByText('M × 1')).toHaveStyle({ color: '#B5AA9C' });
    expect(within(piece(SHORTS_ROW)).getByText('₹999')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('The shop will confirm and arrange a pickup.')).toHaveStyle({ color: '#B5AA9C' });

    // The checkbox: on amber with an ink tick, off the card colour with a #4A3F37 line.
    const on = piece(SHORTS_ROW).children[0] as Parameters<typeof styleOf>[0] & { children: unknown[] };
    expect(on).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#FAB62A' });
    expect(on.children[0]).toHaveStyle({ tintColor: '#17120E' });
    expect(piece(KURTA_ROW).children[0]).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });

    // The radio: on a paper ring and dot, off a #4A3F37 ring.
    const ringOf = (name: string) =>
      (screen.getByRole('radio', { name }).children[0] as { children: unknown[] }).children[0] as {
        children: unknown[];
      };
    const ringOn = ringOf('It does not fit');
    expect(ringOn).toHaveStyle({ borderColor: '#FFFCE3' });
    expect(ringOn.children[0]).toHaveStyle({ backgroundColor: '#FFFCE3' });
    expect(ringOf('Changed my mind')).toHaveStyle({ borderColor: '#4A3F37' });

    // The line under the pieces.
    const lines = hostNodes(view.toJSON() as HostTree).filter((node) => styleOf(node).height === 1);
    expect(lines.map((node) => styleOf(node).backgroundColor)).toEqual(['#2E2622']);

    // Request return: amber with an ink label.
    expect(requestButton()).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(requestButton()).getByText('Request return · 1 item')).toHaveStyle({ color: '#17120E' });
  });

  it.each([
    ['as it opens', false],
    ['once filled in', true],
  ])('draws no light-only colour %s, and changes every colour the design changes', async (_, filled) => {
    const light = await drawnTree('light', filled);
    const dark = await drawnTree('dark', filled);
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });

  it('draws the refusal notes in grey and the line above the button in the body colour', async () => {
    const view = await open(
      [
        answer(order()),
        request(
          ['i1', 'i2'],
          'Damaged or faulty',
          refusedWith('return_not_allowed', { items: { i2: 'window_closed' } }),
        ),
      ],
      'dark',
    );
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(piece(SHORTS_ROW));
    await fireEvent.press(piece(KURTA_ROW));
    await fireEvent.press(screen.getByRole('radio', { name: 'Damaged or faulty' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByText('The return window for Ajrakh Block-Print Kurta has closed.')).toHaveStyle({
      color: '#B5AA9C',
    });
    expect(screen.getByText('Some pieces cannot be returned. You can still send the others.')).toHaveStyle({
      color: '#D9CFC2',
    });
    expect(findLightOnlyColours(view.toJSON() as HostTree)).toEqual([]);
  });

  it('draws an error above the button in the dark danger text', async () => {
    await open(
      [answer(order({ items: [SHORTS] })), request(['i1'], 'It does not fit', refusedWith('rate_limited'))],
      'dark',
    );
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('radio', { name: 'It does not fit' }));
    await fireEvent.press(requestButton());
    expect(await screen.findByRole('alert')).toHaveStyle({ color: '#FFB08A' });
  });

  it('draws the spinner amber while the order loads', async () => {
    const answers = heldAnswers([answer(order())]);
    await open(answers, 'dark');
    expect(screen.getByTestId('return-loading')).toHaveProp('color', '#FAB62A');
    await act(async () => answers.release());
  });
});
