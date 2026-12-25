/**
 * Review your order with the real checkout engine against the pretend Core (`b21Simulator`);
 * the addresses and Core's payment methods come from mocked queries.
 */
import { gql, type InMemoryCache } from '@apollo/client';
import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import type { ColorScheme } from '../../../ui';
import { line, type B21Simulator, type SimLine } from '../../../test/b21Simulator';
import { createCheckoutHarness } from '../../../test/checkoutHarness';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  SchemeProvider,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { CHECKOUT_ADDRESSES, CHECKOUT_OPTIONS } from '../api/checkoutOptions';
import { CheckoutProvider } from '../CheckoutContext';
import type { CheckoutEngine } from '../checkoutEngine';
import type { AttemptStore } from '../data/attemptStore';
import { CheckoutReviewScreen } from '../screens/CheckoutReviewScreen';

beforeAll(() => {
  initI18n();
});

// As Core lists them, every field the review asks for; a blank line2 or landmark is null.
const home = {
  __typename: 'Address' as const,
  id: 'address-1',
  recipientName: 'Riya Shah',
  phone: '+919876543210',
  line1: '12 Satellite Road',
  line2: null,
  landmark: 'Near Iscon Mall',
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: '380015',
  isDefault: true,
};
const work = {
  __typename: 'Address' as const,
  id: 'address-2',
  recipientName: 'Riya at work',
  phone: '+919812345678',
  line1: '5th floor, Titanium City Centre',
  line2: null,
  landmark: null,
  city: 'Ahmedabad',
  state: 'Gujarat',
  pincode: '380054',
  isDefault: false,
};

/** addressSave's answer, as the addresses feature asks for it (AddressUpdate): the whole Address. */
const ADDRESS_SAVE_ANSWER = gql`
  fragment AddressSaveAnswer on Address {
    id
    recipientName
    phone
    line1
    line2
    landmark
    city
    state
    pincode
    isDefault
    label
  }
`;

let sim: B21Simulator;
let engine: CheckoutEngine;
let store: AttemptStore;
let cache: InMemoryCache;
const handlers = {
  onBack: jest.fn(),
  onChangeAddress: jest.fn(),
  onEditAddress: jest.fn(),
  onAddAddress: jest.fn(),
  onResult: jest.fn(),
};

async function open({
  cart = [line('a', { title: 'Denim Shorts' })],
  saved = [home, work],
  methods = ['COD', 'UPI_ON_DELIVERY', 'ONLINE'],
  picked = null,
  unserved = [],
  resumed = false,
  editedOnCore = {},
  bag,
  scheme,
}: {
  cart?: SimLine[];
  saved?: object[];
  methods?: string[];
  picked?: string | null;
  unserved?: string[];
  /** A review of address-1, Cash on delivery, left open by an earlier run of the app. */
  resumed?: boolean;
  /** Saved addresses edited on Core after any review above was quoted, as Core spells them. */
  editedOnCore?: Record<string, Record<string, string>>;
  /** The bag the phone holds; the cart Core has, when not given. */
  bag?: SimLine[];
  /** Draws in this scheme through the real theme provider; without it, outside any (light). */
  scheme?: ColorScheme;
} = {}) {
  ({ sim, engine, store } = createCheckoutHarness(cart));
  unserved.forEach((addressId) => sim.unserve(addressId));
  if (resumed) {
    const attemptId = sim.seedAttempt('key-earlier', 'address-1|COD');
    store.write({ startKey: 'key-earlier', attemptId, phase: 'open', updatedAt: 1 });
    await engine.resume();
  }
  Object.entries(editedOnCore).forEach(([addressId, fields]) => sim.editAddress(addressId, fields));
  const mocks: MockedResponse[] = [
    { request: { query: CHECKOUT_ADDRESSES }, result: { data: { addresses: saved } } },
    {
      request: { query: CHECKOUT_OPTIONS },
      result: { data: { publicConfig: { __typename: 'PublicConfig', paymentMethods: methods } } },
    },
  ];
  cache = createCache();
  const hub = { engine: () => engine, subscribe: () => () => undefined };
  let held = bag ?? cart;
  const review = (visit: number, pickedAddressId: string | null) => (
    <MockedProvider mocks={mocks} cache={cache}>
      <CheckoutProvider hub={hub}>
        <CheckoutReviewScreen pickedAddressId={pickedAddressId} bag={held} visit={visit} {...handlers} />
      </CheckoutProvider>
    </MockedProvider>
  );
  const tree = (visit: number, pickedAddressId: string | null) =>
    scheme ? (
      <SchemeProvider scheme={scheme}>{review(visit, pickedAddressId)}</SchemeProvider>
    ) : (
      review(visit, pickedAddressId)
    );
  const view = await render(tree(1, picked));
  // The route counts each time the review comes into view (opened, or come back to), with the
  // address tapped on Addresses if one was; Back leaves the one picked before.
  revisit = async (visit, pickedAddressId = picked) => {
    await view.rerender(tree(visit, pickedAddressId));
  };
  // Back to the bag, a change there, and Checkout again: a new screen over the same engine and cache.
  reopen = async (changed) => {
    await view.unmount();
    sim.cart = changed;
    held = changed;
    await render(tree(1, picked));
  };
  return view;
}

let reopen: (changed: SimLine[]) => Promise<void>;

let revisit: (visit: number, pickedAddressId?: string | null) => Promise<void>;

/**
 * The address is edited on Addresses (Edit, from Change): Core keeps the new one, and addressSave
 * answers with the whole Address, which the cache takes in. `onCore` is how Core keeps it, when it
 * is spelled differently from the saved address the app lists.
 */
async function editAddress(id: string, changes: Record<string, string | null>, onCore = changes) {
  sim.editAddress(id, onCore);
  const before = [home, work].find((address) => address.id === id)!;
  await act(async () => {
    cache.writeFragment({
      id: cache.identify({ __typename: 'Address', id }),
      fragment: ADDRESS_SAVE_ANSWER,
      data: { ...before, ...changes, label: 'HOME' },
    });
  });
}

const placeButton = (total: string) => screen.findByRole('button', { name: `Place order · ${total}` });
const count = (op: string) => sim.calls.filter((call) => call === op).length;

beforeEach(() => {
  jest.clearAllMocks();
});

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

  it('quotes for the address picked on Addresses, and Change opens Addresses with the one on review', async () => {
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
          <CheckoutReviewScreen pickedAddressId={null} bag={null} visit={1} {...handlers} onResult={again} />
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

  it('cannot be placed once the only address is deleted, though the quote is still open', async () => {
    await open({ saved: [home] });
    await placeButton('₹999');
    // Deleted on Addresses, opened from Change; then back to the review.
    await act(async () => {
      cache.writeQuery({ query: CHECKOUT_ADDRESSES, data: { __typename: 'Query', addresses: [] } });
    });
    await revisit(2);
    expect(await screen.findByText('Add an address to continue')).toBeTruthy();
    expect(engine.getState().phase).toBe('open');
    expect(screen.queryByRole('button', { name: /^Place order/ })).toBeNull();
    expect(count('CheckoutConfirm')).toBe(0);
  });

  it('asks for a new quote, for the address left, when the one on review is deleted', async () => {
    await open({ picked: 'address-2' });
    await placeButton('₹999');
    await act(async () => {
      cache.writeQuery({ query: CHECKOUT_ADDRESSES, data: { __typename: 'Query', addresses: [home] } });
    });
    await revisit(2, null);
    await waitFor(() => expect(engine.getState().requested?.addressId).toBe('address-1'));
    expect(await placeButton('₹999')).toBeEnabled();
    expect(count('CheckoutStart')).toBe(2);
  });

  it('goes back to the bag without touching the review', async () => {
    await open();
    await placeButton('₹999');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalled();
    expect(count('CheckoutCancel')).toBe(0);
  });

  it('totals two pieces as designed: the box, the note and Place order with the total', async () => {
    await open({
      cart: [
        line('a', { title: 'Denim Boyfriend Shorts', unitPricePaise: 99_900 }),
        line('b', { title: 'Ajrakh Block-Print Kurta', size: 'L', unitPricePaise: 255_000 }),
      ],
    });
    const place = await placeButton('₹3,549');
    expect(place).toBeEnabled();
    expect(screen.getByRole('header', { name: 'Review your order' })).toHaveStyle({ fontSize: 28 });
    expect(screen.getByText('Deliver to')).toHaveStyle({ fontSize: 19 });
    expect(screen.getByText('Pay on delivery')).toHaveStyle({ fontSize: 19 });
    expect(screen.getByText('Denim Boyfriend Shorts · M × 1')).toHaveStyle({ fontSize: 15 });
    expect(screen.getByText('Ajrakh Block-Print Kurta · L × 1')).toBeTruthy();
    expect(screen.getByText('₹2,550')).toHaveStyle({ fontSize: 15, textAlign: 'right' });
    expect(screen.getByText('Total')).toHaveStyle({ fontSize: 16 });
    // The total in the box is 24; the other ₹3,549 is the button's label.
    expect(screen.getAllByText('₹3,549').some((node) => node.props.style?.fontSize === 24)).toBe(true);
    // The address on review is ringed 2 in navy.
    expect(screen.getByTestId('checkout-address')).toHaveStyle({ borderWidth: 2, borderColor: lightColors.brand });
  });

  it('Change opens Addresses, and reports the way to pay chosen as a checked radio', async () => {
    await open();
    await placeButton('₹999');
    expect(screen.getByRole('radio', { name: 'Cash on delivery' }).props.accessibilityState).toMatchObject({
      checked: true,
    });
    expect(screen.getByRole('radio', { name: 'UPI on delivery' }).props.accessibilityState).toMatchObject({
      checked: false,
    });
    // S-31 draws Change, its pencil and its label, in ink like the screen's other controls.
    expect(screen.getByText('Change')).toHaveStyle({ fontSize: 14, color: lightColors.textPrimary });
    expect(screen.getByTestId('checkout-change-icon', { includeHiddenElements: true })).toHaveStyle({
      width: 15,
      height: 15,
      tintColor: lightColors.textPrimary,
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Change the delivery address' }));
    expect(handlers.onChangeAddress).toHaveBeenCalledWith('address-1');
  });
});

describe('the bag, changed since it was quoted', () => {
  const shorts = line('a', { title: 'Denim Shorts' });
  const shirt = line('b', { title: 'Linen Shirt' });

  it('asks again on coming back to checkout, and shows the new bag', async () => {
    await open();
    await placeButton('₹999');
    const first = engine.getState().attempt!.id;

    await reopen([shorts, shirt]);
    expect(await placeButton('₹1,998')).toBeTruthy();
    expect(screen.getByText('Linen Shirt · M × 1')).toBeTruthy();
    expect(sim.statusOf(first)).toBe('CANCELLED');
    expect(count('CheckoutStart')).toBe(2);
  });

  it('asks again when only a quantity changed', async () => {
    await open();
    await placeButton('₹999');
    await reopen([{ ...shorts, quantity: 3 }]);
    expect(await placeButton('₹2,997')).toBeTruthy();
    expect(count('CheckoutStart')).toBe(2);
  });

  it('keeps the quote when the same bag comes back in another order', async () => {
    await open({ cart: [shorts, shirt] });
    await placeButton('₹1,998');
    await reopen([shirt, shorts]);
    expect(await placeButton('₹1,998')).toBeEnabled();
    expect(count('CheckoutStart')).toBe(1);
  });

  it('asks again for a review left open by an earlier run for another bag', async () => {
    await open({ resumed: true, cart: [shorts], bag: [shorts, shirt] });
    await waitFor(() => expect(count('CheckoutStart')).toBe(1));
  });

  it('asks only once when the bag held here never reads as the quote does', async () => {
    await open({ resumed: true, cart: [shorts], bag: [shorts, shirt] });
    await placeButton('₹999');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(count('CheckoutStart')).toBe(1);
    expect(screen.getByRole('button', { name: 'Place order · ₹999' })).toBeEnabled();
  });
});

describe('the address on review, edited since it was quoted', () => {
  it('asks Core again when it is edited on Addresses and tapped, then shows and places the new one', async () => {
    await open();
    await placeButton('₹999');
    const first = engine.getState().attempt!.id;

    // Change, Edit on the address on review (only its phone), Save, then tap it.
    await editAddress('address-1', { phone: '+919999900000' });
    await revisit(2, 'address-1');
    expect(await screen.findByText('Near Iscon Mall · +91 99999 00000')).toBeTruthy();
    expect(count('CheckoutStart')).toBe(2);
    expect(sim.statusOf(first)).toBe('CANCELLED');

    await fireEvent.press(await placeButton('₹999'));
    await waitFor(() => expect(sim.orders).toHaveLength(1));
    expect(sim.orders[0]!.attemptId).toBe(engine.getState().attempt!.id);
    expect(sim.orders[0]!.attemptId).not.toBe(first);
  });

  it('asks Core again when the shopper comes Back after editing, nothing picked', async () => {
    await open();
    await placeButton('₹999');
    await editAddress('address-1', { line1: '14 Satellite Road' });
    await revisit(2);
    expect(await screen.findByText('14 Satellite Road, Ahmedabad 380015')).toBeTruthy();
    expect(count('CheckoutStart')).toBe(2);
  });

  it('asks again for the address picked before, when it is edited and the shopper comes Back', async () => {
    await open({ picked: 'address-2' });
    await placeButton('₹999');
    await editAddress('address-2', { landmark: 'Opposite Iscon Temple' });
    await revisit(2);
    expect(await screen.findByText('Opposite Iscon Temple · +91 98123 45678')).toBeTruthy();
    expect(engine.getState().requested?.addressId).toBe('address-2');
    expect(count('CheckoutStart')).toBe(2);
  });

  it('keeps quoting the address on review, not the default, when its street is edited and nothing is picked', async () => {
    await open({ picked: 'address-2' });
    await placeButton('₹999');
    // The review opened again from the bag: nothing picked on it, the quote still for address-2.
    await revisit(2, null);
    expect(count('CheckoutStart')).toBe(1);

    // Change, Edit address-2's street (Core's copy is no longer recognised by it), Save, Back.
    await editAddress('address-2', { line1: '6th floor, Titanium City Centre' });
    await revisit(3, null);
    expect(await screen.findByText('6th floor, Titanium City Centre, Ahmedabad 380054')).toBeTruthy();
    expect(engine.getState().requested?.addressId).toBe('address-2');
    expect(count('CheckoutStart')).toBe(2);
  });

  it("asks once for one edit, even when Core's copy is spelled differently from the saved address", async () => {
    await open();
    await placeButton('₹999');
    await editAddress('address-1', { phone: '+919999900000' }, { phone: '+91 99999-00000' });
    await revisit(2, 'address-1');
    await waitFor(() => expect(count('CheckoutStart')).toBe(2));
    await placeButton('₹999');
    await revisit(3, 'address-1');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(count('CheckoutStart')).toBe(2);
    expect(engine.getState().phase).toBe('open');
  });

  it('keeps a review left open by an earlier run while its address is unchanged', async () => {
    await open({ resumed: true });
    await placeButton('₹999');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(count('CheckoutStart')).toBe(0);
  });

  it('asks again for a review left open by an earlier run when its address was edited since', async () => {
    // Edited after that review was quoted: Core's copy in it has the old phone.
    await open({
      resumed: true,
      editedOnCore: { 'address-1': { phone: '+919999900000' } },
      saved: [{ ...home, phone: '+919999900000' }, work],
    });
    const [earlier] = sim.attemptIds();
    expect(await screen.findByText('Near Iscon Mall · +91 99999 00000')).toBeTruthy();
    expect(count('CheckoutStart')).toBe(1);
    expect(sim.statusOf(earlier!)).toBe('CANCELLED');
  });
});

describe('Review your order in dark (S-31)', () => {
  /** The first child element of a node. */
  function firstChild(node: { children: (unknown | string)[] } | null | undefined) {
    const child = node?.children[0];
    if (child === undefined || typeof child === 'string') throw new Error('no child');
    return child as ReturnType<typeof screen.getByRole>;
  }

  /**
   * Draws the review in light, then in dark, each with its own pretend Core and waited on until
   * `ready` resolves; returns the dark tree and what did not change. The quote is asked for after the
   * first render, so findUnchangedColours (which captures at once) would only see the placeholder.
   */
  async function sweeps(options: Parameters<typeof open>[0], ready: () => Promise<unknown>) {
    await open({ ...options, scheme: 'light' });
    await ready();
    const light = screen.toJSON() as HostTree;
    await screen.unmount();
    await open({ ...options, scheme: 'dark' });
    await ready();
    const dark = screen.toJSON() as HostTree;
    return { dark, unchanged: diffColours(light, dark) };
  }

  it('draws the quote on ink: #1A1512 cards, paper titles and Change, the address ringed amber', async () => {
    await open({ scheme: 'dark' });
    const place = await placeButton('₹999');
    expect(styleOf(screen.toJSON() as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByTestId('checkout-summary')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#2E2622' });
    expect(screen.getByTestId('checkout-address')).toHaveStyle({
      backgroundColor: '#1A1512',
      borderWidth: 2,
      borderColor: '#FAB62A',
    });
    expect(screen.getByRole('header', { name: 'Review your order' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Deliver to')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Pay on delivery')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Riya Shah')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('12 Satellite Road, Ahmedabad 380015')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Near Iscon Mall · +91 98765 43210')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Kalki Studio · 1 delivery')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Denim Shorts · M × 1')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Free')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Total')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Prices and delivery are confirmed by Shazlo and held for 30 minutes.')).toHaveStyle({
      color: '#B5AA9C',
    });
    // S-31 draws Change in ink, so it is paper in dark.
    expect(screen.getByText('Change')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByTestId('checkout-change-icon', { includeHiddenElements: true })).toHaveStyle({
      tintColor: '#FFFCE3',
    });
    // The picked way to pay: a paper ring and dot; the others a #4A3F37 ring.
    const on = firstChild(firstChild(screen.getByRole('radio', { name: 'Cash on delivery' })));
    expect(on).toHaveStyle({ borderColor: '#FFFCE3' });
    expect(firstChild(on)).toHaveStyle({ backgroundColor: '#FFFCE3' });
    expect(firstChild(firstChild(screen.getByRole('radio', { name: 'UPI on delivery' })))).toHaveStyle({
      borderColor: '#4A3F37',
    });
    expect(screen.getByText('Cash on delivery')).toHaveStyle({ color: '#FFFCE3' });
    // Place order: amber with an ink label.
    expect(place).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('Place order · ₹999')).toHaveStyle({ color: '#17120E' });
  });

  it('leaves no light colour on the quote', async () => {
    const { dark, unchanged } = await sweeps({}, () => placeButton('₹999'));
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('leaves no light colour on the no-address message', async () => {
    const { dark, unchanged } = await sweeps({ saved: [] }, () => screen.findByText('Add an address to continue'));
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(unchanged).toEqual([]);
  });

  it('draws the reason Core ended a review on a raised #241D19 box with paper text', async () => {
    await open({ scheme: 'dark' });
    await placeButton('₹999');
    sim.beforeHandling('CheckoutConfirm', () => {
      sim.cart = [...sim.cart, line('b', { title: 'Kurta' })];
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Place order · ₹999' }));
    const notice = await screen.findByText('Your bag changed after you reviewed it. Here is the new total.');
    expect(notice).toHaveStyle({ color: '#FFFCE3' });
    expect(notice.parent).toHaveStyle({ backgroundColor: '#241D19' });
    await placeButton('₹1,998');
    expect(findLightOnlyColours(screen.toJSON() as HostTree)).toEqual([]);
  });

  it('keeps light as it was: the notice on the pale tint, the ring navy', async () => {
    await open({ scheme: 'light' });
    await placeButton('₹999');
    expect(screen.getByTestId('checkout-address')).toHaveStyle({ borderColor: lightColors.brand });
    expect(styleOf(screen.toJSON() as HostNode).backgroundColor).toBe(lightColors.background);
  });
});
