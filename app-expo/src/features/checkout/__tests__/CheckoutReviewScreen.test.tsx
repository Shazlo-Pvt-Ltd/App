/**
 * Review your order with the real checkout engine against the pretend Core (`b21Simulator`);
 * the addresses and Core's payment methods come from mocked queries.
 */
import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { line, type B21Simulator, type SimLine } from '../../../test/b21Simulator';
import { createCheckoutHarness } from '../../../test/checkoutHarness';
import { CHECKOUT_ADDRESSES, CHECKOUT_OPTIONS } from '../api/checkoutOptions';
import { CheckoutProvider } from '../CheckoutContext';
import type { CheckoutEngine } from '../checkoutEngine';
import { CheckoutReviewScreen } from '../screens/CheckoutReviewScreen';

beforeAll(() => {
  initI18n();
});

const home = {
  __typename: 'Address',
  id: 'address-1',
  recipientName: 'Riya Shah',
  line1: '12 Satellite Road',
  pincode: '380015',
  isDefault: true,
};
const work = {
  __typename: 'Address',
  id: 'address-2',
  recipientName: 'Riya at work',
  line1: '5th floor, Titanium City Centre',
  pincode: '380054',
  isDefault: false,
};

let sim: B21Simulator;
let engine: CheckoutEngine;
const handlers = {
  onBack: jest.fn(),
  onChangeAddress: jest.fn(),
  onEditAddress: jest.fn(),
  onAddAddress: jest.fn(),
  onResult: jest.fn(),
};

function open({
  cart = [line('a', { title: 'Denim Shorts' })],
  saved = [home, work],
  methods = ['COD', 'UPI_ON_DELIVERY', 'ONLINE'],
  picked = null,
  unserved = [],
}: { cart?: SimLine[]; saved?: object[]; methods?: string[]; picked?: string | null; unserved?: string[] } = {}) {
  ({ sim, engine } = createCheckoutHarness(cart));
  unserved.forEach((addressId) => sim.unserve(addressId));
  const mocks: MockedResponse[] = [
    { request: { query: CHECKOUT_ADDRESSES }, result: { data: { addresses: saved } } },
    {
      request: { query: CHECKOUT_OPTIONS },
      result: { data: { publicConfig: { __typename: 'PublicConfig', paymentMethods: methods } } },
    },
  ];
  const cache = createCache();
  const hub = { engine: () => engine, subscribe: () => () => undefined };
  const tree = (visit: number) => (
    <MockedProvider mocks={mocks} cache={cache}>
      <CheckoutProvider hub={hub}>
        <CheckoutReviewScreen pickedAddressId={picked} visit={visit} {...handlers} />
      </CheckoutProvider>
    </MockedProvider>
  );
  const view = render(tree(1));
  // The route counts each time the review comes into view (opened, or come back to).
  revisit = async (visit) => {
    await (await view).rerender(tree(visit));
  };
  return view;
}

let revisit: (visit: number) => Promise<void>;

const placeButton = (total: string) => screen.findByRole('button', { name: `Place order · ${total}` });
const count = (op: string) => sim.calls.filter((call) => call === op).length;

beforeEach(() => jest.clearAllMocks());

describe('Review your order', () => {
  it("quotes for the default address and the first way to pay, and shows Core's quote as designed", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Review your order' })).toBeTruthy();
    expect(await placeButton('₹999')).toBeTruthy();
    expect(engine.getState().requested).toEqual({ addressId: 'address-1', paymentMethod: 'COD' });
    expect(screen.getByText('Riya Shah')).toBeTruthy();
    expect(screen.getByText('12 Satellite Road, Ahmedabad 380015')).toBeTruthy();
    expect(screen.getByText('Near Iscon Mall · +91 98765 43210')).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Cash on delivery' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    expect(screen.getByText('Kalki Studio · 1 delivery')).toBeTruthy();
    expect(screen.getByText('Denim Shorts · M × 1')).toBeTruthy();
    expect(screen.getByText('Free')).toBeTruthy();
    expect(screen.getAllByText('₹999').length).toBeGreaterThan(0);
    expect(screen.getByText('Prices and delivery are confirmed by Shazlo and held for 30 minutes.')).toBeTruthy();
    // Core's quote has no MRP, so the design's MRP rows are left out.
    expect(screen.queryByText('MRP total')).toBeNull();
    expect(count('CheckoutStart')).toBe(1);
  });

  it('offers only what Core lists and can be paid on delivery, never Online', async () => {
    await open({ methods: ['COD', 'ONLINE'] });
    await placeButton('₹999');
    expect(screen.getByRole('radio', { name: 'Cash on delivery' })).toBeTruthy();
    expect(screen.queryByRole('radio', { name: 'UPI on delivery' })).toBeNull();
    expect(screen.queryByText(/online/i)).toBeNull();
  });

  it('asks Core for a new quote when the way to pay changes, ending the one on review first', async () => {
    await open();
    await placeButton('₹999');
    const first = engine.getState().attempt!.id;
    await fireEvent.press(screen.getByRole('radio', { name: 'UPI on delivery' }));
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: 'UPI on delivery' }).props.accessibilityState).toMatchObject({
        checked: true,
      }),
    );
    expect(sim.statusOf(first)).toBe('CANCELLED');
    expect(engine.getState().attempt?.paymentMethod).toBe('UPI_ON_DELIVERY');
    expect(count('CheckoutStart')).toBe(2);
  });

  it('quotes for the address picked on Delivery address, and Change opens it with the one on review', async () => {
    await open({ picked: 'address-2' });
    await placeButton('₹999');
    expect(screen.getByText('Riya at work')).toBeTruthy();
    expect(engine.getState().requested?.addressId).toBe('address-2');
    await fireEvent.press(screen.getByRole('button', { name: 'Change the delivery address' }));
    expect(handlers.onChangeAddress).toHaveBeenCalledWith('address-2');
  });

  it('places the order and opens the result once, even when the screen is drawn again after', async () => {
    const view = await open();
    await fireEvent.press(await placeButton('₹999'));
    await waitFor(() => expect(handlers.onResult).toHaveBeenCalledTimes(1));
    expect(sim.orders).toHaveLength(1);

    // The route draws the screen again (new callbacks): the result must not open a second time.
    const again = jest.fn();
    await view.rerender(
      <MockedProvider mocks={[]} cache={createCache()}>
        <CheckoutProvider hub={{ engine: () => engine, subscribe: () => () => undefined }}>
          <CheckoutReviewScreen pickedAddressId={null} visit={1} {...handlers} onResult={again} />
        </CheckoutProvider>
      </MockedProvider>,
    );
    expect(again).not.toHaveBeenCalled();
    expect(handlers.onResult).toHaveBeenCalledTimes(1);
  });

  it('says the bag changed, places nothing, and shows the new quote', async () => {
    await open();
    await placeButton('₹999');
    sim.beforeHandling('CheckoutConfirm', () => {
      sim.cart = [...sim.cart, line('b', { title: 'Kurta' })];
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Place order · ₹999' }));
    expect(await screen.findByText('Your bag changed after you reviewed it. Here is the new total.')).toBeTruthy();
    expect(await placeButton('₹1,998')).toBeTruthy();
    expect(screen.getByText('Kurta · M × 1')).toBeTruthy();
    expect(sim.orders).toHaveLength(0);
    expect(handlers.onResult).not.toHaveBeenCalled();
  });

  it('says why Core would not quote, and does not ask again by itself', async () => {
    await open({ cart: [] });
    expect(await screen.findByText('Your bag is empty.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(count('CheckoutStart')).toBe(1);
    expect(screen.queryByRole('button', { name: /^Place order/ })).toBeNull();
  });

  it('opens the result (Finishing your order) when Place order gets no answer', async () => {
    await open();
    await placeButton('₹999');
    sim.cutOff('CheckoutConfirm');
    await fireEvent.press(screen.getByRole('button', { name: 'Place order · ₹999' }));
    await waitFor(() => expect(handlers.onResult).toHaveBeenCalledTimes(1));
    expect(engine.getState()).toMatchObject({ phase: 'reconciling', orderSent: true });
    expect(sim.orders).toHaveLength(0);
  });

  it('asks Core again each time the review comes into view, so a fixed address goes through', async () => {
    await open({ unserved: ['address-1'] });
    expect(await screen.findByText("We don't deliver to this address yet. Edit it, or choose another.")).toBeTruthy();
    expect(count('CheckoutStart')).toBe(1);

    // The address is edited (on Profile, or from here) to a pincode Core delivers to.
    sim.serve('address-1');
    await revisit(2);
    expect(await placeButton('₹999')).toBeTruthy();
    expect(count('CheckoutStart')).toBe(2);
  });

  it('offers to edit the address, or choose another, when Core does not deliver to it', async () => {
    await open({ unserved: ['address-1'] });
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit this address' }));
    expect(handlers.onEditAddress).toHaveBeenCalledWith('address-1');
    await fireEvent.press(screen.getByRole('button', { name: 'Choose another address' }));
    expect(handlers.onChangeAddress).toHaveBeenCalledWith('address-1');
  });

  it('asks for an address first when none is saved', async () => {
    await open({ saved: [] });
    expect(await screen.findByText('Add an address to continue')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Add an address' }));
    expect(handlers.onAddAddress).toHaveBeenCalled();
    expect(count('CheckoutStart')).toBe(0);
  });

  it('goes back to the bag without touching the review', async () => {
    await open();
    await placeButton('₹999');
    await fireEvent.press(screen.getByRole('button', { name: 'Back to bag' }));
    expect(handlers.onBack).toHaveBeenCalled();
    expect(count('CheckoutCancel')).toBe(0);
  });
});
