/** After Place order, with the real checkout engine against the pretend Core (`b21Simulator`). */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ColorScheme } from '../../../ui';

import { initI18n } from '../../../lib/i18n';
import { fontFamily, typography } from '../../../ui';
import { line, type SimLine } from '../../../test/b21Simulator';
import { createCheckoutHarness } from '../../../test/checkoutHarness';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { CheckoutProvider } from '../CheckoutContext';
import { CheckoutResultScreen } from '../screens/CheckoutResultScreen';

beforeAll(() => {
  initI18n();
});

const COD = { addressId: 'address-1', paymentMethod: 'COD' } as const;
const handlers = { onViewOrders: jest.fn(), onKeepSwiping: jest.fn(), onBackToBag: jest.fn() };

let harness: ReturnType<typeof createCheckoutHarness>;

async function placed(cart?: SimLine[], method: 'COD' | 'UPI_ON_DELIVERY' = 'COD') {
  harness = createCheckoutHarness(cart);
  await harness.engine.start({ ...COD, paymentMethod: method });
  await harness.engine.confirm();
}

/** Place order sent, and its answer never came. */
async function unanswered(lose: 'answer' | 'request') {
  harness = createCheckoutHarness();
  await harness.engine.start(COD);
  if (lose === 'answer') harness.sim.loseAnswers('CheckoutConfirm');
  else harness.sim.cutOff('CheckoutConfirm');
  await harness.engine.confirm();
  harness.sim.answerAgain('CheckoutConfirm');
  harness.sim.reconnect('CheckoutConfirm');
}

const open = () =>
  render(
    <CheckoutProvider hub={harness.hub}>
      <CheckoutResultScreen {...handlers} />
    </CheckoutProvider>,
  );

beforeEach(() => jest.clearAllMocks());

describe('Order placed', () => {
  it('shows the order as designed, and leaving it ends the checkout', async () => {
    await placed();
    const view = await open();
    expect(screen.getByRole('header', { name: 'Your order is placed!' })).toBeTruthy();
    expect(screen.getByText('Kalki Studio will confirm it soon. Pay ₹999 in cash when it arrives.')).toBeTruthy();
    expect(screen.getByText('SHZ-2026-000001')).toBeTruthy();
    expect(screen.getAllByText('Placed')).toHaveLength(2); // the pill and the first step
    expect(screen.getByText(/^Today, \d{1,2}:\d{2} [ap]m$|^\d{1,2} [A-Z][a-z]{2}, \d{1,2}:\d{2} [ap]m$/)).toBeTruthy();
    expect(screen.getByText('Confirmed by the shop')).toBeTruthy();
    expect(screen.getByText('Usually within a day')).toBeTruthy();
    expect(screen.getByText('Delivered · pay ₹999')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'View my orders' }));
    expect(handlers.onViewOrders).toHaveBeenCalled();
    expect(harness.engine.getState().phase).toBe('committed');
    await view.unmount();
    expect(harness.engine.getState().phase).toBe('idle');
    expect(harness.store.read()).toBeNull();
  });

  it('shows the Placed pill, the number in mono and the timeline as designed, and both buttons still lead on', async () => {
    await placed();
    await open();
    const pill = screen.getByTestId('order-status');
    expect(pill).toHaveStyle({ backgroundColor: lightColors.surface, minHeight: 22 });
    expect(within(pill).getByText('Placed')).toHaveStyle({ fontSize: 13 });
    expect(screen.getByText('SHZ-2026-000001')).toHaveStyle({
      fontFamily: typography.mono.fontFamily,
      fontSize: 13,
      color: lightColors.textTertiary,
    });
    expect(screen.getByTestId('order-placed-mark')).toHaveStyle({ width: 88, backgroundColor: lightColors.surface });
    expect(screen.getByRole('header', { name: 'Your order is placed!' })).toHaveStyle({ fontSize: 26 });
    expect(screen.getByText('Confirmed by the shop')).toHaveStyle({ fontSize: 15, color: lightColors.textSecondary });

    const orders = screen.getByRole('button', { name: 'View my orders' });
    const swiping = screen.getByRole('button', { name: 'Keep swiping' });
    expect(orders).toHaveStyle({ minHeight: 54, backgroundColor: lightColors.brand });
    expect(swiping).toHaveStyle({ minHeight: 52, borderColor: lightColors.borderButton });
    await fireEvent.press(orders);
    expect(handlers.onViewOrders).toHaveBeenCalledTimes(1);
    await fireEvent.press(swiping);
    expect(handlers.onKeepSwiping).toHaveBeenCalledTimes(1);
  });

  it('says UPI when it is paid by UPI on delivery', async () => {
    await placed(undefined, 'UPI_ON_DELIVERY');
    await open();
    expect(screen.getByText('Kalki Studio will confirm it soon. Pay ₹999 by UPI when it arrives.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Keep swiping' }));
    expect(handlers.onKeepSwiping).toHaveBeenCalled();
  });

  it("shows each shop's order when the bag held more than one shop", async () => {
    await placed([line('a'), line('b', { vendorId: 'vendor-2', vendorName: 'Ajrakh House', unitPricePaise: 250_000 })]);
    await open();
    expect(screen.getByRole('header', { name: 'Your orders are placed!' })).toBeTruthy();
    expect(
      screen.getByText('2 shops will confirm their orders soon. Pay ₹3,499 in cash when it arrives.'),
    ).toBeTruthy();
    expect(screen.getByText('Kalki Studio')).toBeTruthy();
    expect(screen.getByText('Ajrakh House')).toBeTruthy();
    expect(screen.getByText('Delivered · pay ₹2,500')).toBeTruthy();
  });

  it('says an earlier order went through when the fence found it placed', async () => {
    harness = createCheckoutHarness();
    harness.sim.seedAttempt('key-1', 'address-2|COD', 'COMMITTED');
    await harness.engine.start(COD);
    await open();
    expect(screen.getByRole('header', { name: 'Your earlier order went through' })).toBeTruthy();
    expect(screen.getByText('It was placed before you started again, so nothing new was placed.')).toBeTruthy();
  });
});

describe('Finishing your order', () => {
  it('waits for Core while the answer is unknown, and says stopped once Core has cancelled it', async () => {
    await unanswered('request');
    await open();
    expect(screen.getByRole('header', { name: 'Finishing your order…' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Stop this order' }));
    expect(await screen.findByRole('header', { name: 'Your order was stopped' })).toBeTruthy();
    expect(screen.getByText('Nothing was placed.')).toBeTruthy();
    expect(harness.sim.orders).toHaveLength(0);
    await fireEvent.press(screen.getByRole('button', { name: 'Back to bag' }));
    expect(handlers.onBackToBag).toHaveBeenCalled();
  });

  it('shows the order, never "stopped", when Core had already placed it', async () => {
    await unanswered('answer');
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Stop this order' }));
    expect(await screen.findByRole('header', { name: 'Your order went through' })).toBeTruthy();
    expect(screen.getByText('It was placed before it could be stopped.')).toBeTruthy();
    expect(screen.queryByText('Your order was stopped')).toBeNull();
    expect(harness.sim.orders).toHaveLength(1);
  });

  it('keeps finishing, without saying stopped, while Core cannot be reached', async () => {
    await unanswered('request');
    harness.sim.network.down = true;
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Stop this order' }));
    await waitFor(() => expect(harness.engine.getState().phase).toBe('reconciling'));
    expect(screen.getByRole('header', { name: 'Finishing your order…' })).toBeTruthy();
    expect(screen.queryByText('Your order was stopped')).toBeNull();
  });

  it('says why it was not placed when Core refuses it on the next try', async () => {
    await unanswered('request');
    harness.sim.cart = [...harness.sim.cart, line('b')];
    await open();
    harness.tick();
    expect(await screen.findByRole('header', { name: 'Your order was not placed' })).toBeTruthy();
    expect(screen.getByText('Your bag changed while it was being placed.')).toBeTruthy();
    expect(harness.sim.orders).toHaveLength(0);
  });
});

describe('nothing to show', () => {
  it('says there is no order on its way', async () => {
    harness = createCheckoutHarness();
    await open();
    expect(screen.getByRole('header', { name: 'There is no order on its way.' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back to bag' }));
    expect(handlers.onBackToBag).toHaveBeenCalled();
  });
});

describe('in dark (S-34)', () => {
  const screenUi = () => (
    <CheckoutProvider hub={harness.hub}>
      <CheckoutResultScreen {...handlers} />
    </CheckoutProvider>
  );

  /** Sets up `before` and draws the screen in `scheme`; the tree is captured before it unmounts. */
  async function drawn(before: () => Promise<void>, scheme: ColorScheme) {
    await before();
    const view = await renderInScheme(screenUi(), scheme);
    return view.toJSON() as HostTree;
  }

  /**
   * Both sweeps. Leaving the screen ends a placed checkout, so the light and the dark pass each get
   * their own harness (findUnchangedColours would draw the dark pass with nothing left to show).
   */
  async function sweeps(before: () => Promise<void>) {
    const light = await drawn(before, 'light');
    await screen.unmount();
    const dark = await drawn(before, 'dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    return diffColours(light, dark);
  }

  it('draws Order placed on ink: the mark circle raised, the number #B5AA9C in mono, the pill #241D19', async () => {
    const tree = await drawn(placed, 'dark');
    expect(styleOf(tree as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByTestId('order-placed-mark')).toHaveStyle({ backgroundColor: '#241D19' });
    expect(screen.getByRole('header', { name: 'Your order is placed!' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Kalki Studio will confirm it soon. Pay ₹999 in cash when it arrives.')).toHaveStyle({
      color: '#D9CFC2',
    });
    expect(screen.getByText('SHZ-2026-000001')).toHaveStyle({
      fontFamily: fontFamily.mono,
      fontSize: 13,
      color: '#B5AA9C',
    });
    const pill = screen.getByTestId('order-status');
    expect(pill).toHaveStyle({ backgroundColor: '#241D19' });
    expect(within(pill).getByText('Placed')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Confirmed by the shop')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByRole('button', { name: 'View my orders' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('View my orders')).toHaveStyle({ color: '#17120E' });
  });

  it('draws the order card on #1A1512 with a #2E2622 line, the done dot amber and later dots on the card', async () => {
    await drawn(placed, 'dark');
    const card = screen.getByTestId('order-status').parent?.parent;
    expect(card).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#2E2622' });
    const dots = screen.container.queryAll(
      (node) => node.type === 'View' && styleOf(node).width === 12 && styleOf(node).height === 12,
    );
    expect(dots.map((dot) => styleOf(dot).backgroundColor)).toEqual(['#FAB62A', '#1A1512', '#1A1512', '#1A1512']);
    expect(styleOf(dots[1]!).borderColor).toBe('#4A3F37');
  });

  it('leaves no light colour on Order placed', async () => {
    expect(await sweeps(placed)).toEqual([]);
  });

  it('turns the Finishing spinner amber, and leaves no light colour there', async () => {
    await drawn(() => unanswered('request'), 'dark');
    const [spinner] = screen.container.queryAll((node) => node.type === 'ActivityIndicator');
    expect(spinner?.props.color).toBe('#FAB62A');
    await screen.unmount();
    expect(await sweeps(() => unanswered('request'))).toEqual([]);
  });

  it('leaves no light colour when nothing is on its way', async () => {
    expect(
      await sweeps(async () => {
        harness = createCheckoutHarness();
      }),
    ).toEqual([]);
  });

  it('keeps the light spinner navy', async () => {
    await drawn(() => unanswered('request'), 'light');
    const [spinner] = screen.container.queryAll((node) => node.type === 'ActivityIndicator');
    expect(spinner?.props.color).toBe(lightColors.brand);
  });
});
