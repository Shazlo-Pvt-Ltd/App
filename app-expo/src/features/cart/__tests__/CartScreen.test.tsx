import type { ApolloClient } from '@apollo/client';
import { useApolloClient } from '@apollo/client/react';
import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { useEffect } from 'react';
import { StyleSheet, type Insets } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { MIN_TOUCH_TARGET_DP } from '../../../ui';
import { CART_ADD } from '../api/addToBag';
import { BAG, CART_REMOVE, CART_SET_QUANTITY } from '../api/bag';
import { BAG_SIZES } from '../api/bagSizes';
import { CartScreen } from '../screens/CartScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import {
  diffColours,
  findLightOnlyColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostTree,
} from '../../../test/theme';
import type { ColorScheme } from '../../../ui';

beforeAll(() => {
  initI18n();
});

interface SizeSpec {
  size: string;
  inStock?: boolean | null;
}

interface LineSpec {
  id: string;
  title: string;
  brand?: string;
  quantity?: number;
  /** The product's id; lines of one piece share it. */
  product?: string;
  size?: string;
  pricePaise?: number;
  inStock?: boolean | null;
  /** Every size of the piece, for BagSizes. */
  sizes?: SizeSpec[];
  sizeChart?: boolean;
}

const variantId = (product: string, size: string) => `${product}-${size.toLowerCase()}`;
const ALL_SIZES: SizeSpec[] = [{ size: 'S' }, { size: 'M' }, { size: 'L' }, { size: 'XL' }];

function line({
  id,
  title,
  brand = 'Bonkers Corner',
  quantity = 1,
  product = `${id}-p`,
  size = 'M',
  pricePaise = 179_900,
  inStock = true,
}: LineSpec) {
  return {
    __typename: 'CartLine',
    id,
    quantity,
    variant: { __typename: 'Variant', id: variantId(product, size), size, pricePaise, mrpPaise: 239_900, inStock },
    product: {
      __typename: 'Product',
      id: product,
      title,
      brandName: brand,
      vendor: { __typename: 'Vendor', id: 'v1', name: 'Store' },
      images: [{ __typename: 'ProductImage', url: `https://img.example/${id}.jpg`, position: 0 }],
      minPricePaise: pricePaise,
      buyable: true,
      externalUrl: null,
    },
  };
}

type Line = ReturnType<typeof line>;

/** A line as BagSizes sees it: the piece's every size, priced as the line. */
function sizesOf(spec: LineSpec) {
  const product = spec.product ?? `${spec.id}-p`;
  const pricePaise = spec.pricePaise ?? 179_900;
  return {
    __typename: 'CartLine',
    id: spec.id,
    product: {
      __typename: 'Product',
      id: product,
      variants: (spec.sizes ?? ALL_SIZES).map(({ size, inStock = true }) => ({
        __typename: 'Variant',
        id: variantId(product, size),
        size,
        inStock,
        pricePaise,
        mrpPaise: 239_900,
      })),
      sizeChart: spec.sizeChart
        ? {
            __typename: 'SizeChart',
            sizeGroup: 'tops',
            unit: 'cm',
            columns: ['chest'],
            rows: [{ __typename: 'SizeChartRow', size: 'M', values: [101.5] }],
            photoUrl: null,
          }
        : null,
    },
  };
}

const cart = (lines: Line[], subtotalPaise = 0) => ({ __typename: 'Cart', subtotalPaise, lines });

const bag = (lines: Line[], subtotalPaise = 0): MockedResponse => ({
  request: { query: BAG },
  result: { data: { cart: cart(lines, subtotalPaise) } },
});

const sizes = (specs: LineSpec[]): MockedResponse => ({
  request: { query: BAG_SIZES },
  delay: 0,
  result: { data: { cart: { __typename: 'Cart', lines: specs.map(sizesOf) } } },
});

/** The bag and its sizes asked for again (after a failed change), noted in `calls`. */
function bagAgain(lines: Line[], subtotalPaise: number, specs: LineSpec[]): MockedResponse[] {
  return [
    {
      request: { query: BAG },
      result: () => {
        calls.push('bag');
        return { data: { cart: cart(lines, subtotalPaise) } };
      },
    },
    {
      request: { query: BAG_SIZES },
      result: () => {
        calls.push('sizes');
        return { data: { cart: { __typename: 'Cart', lines: specs.map(sizesOf) } } };
      },
    },
  ];
}

/** The calls Core received, in order. */
let calls: string[] = [];

function removal(lineId: string, answer: ReturnType<typeof cart> | Error): MockedResponse {
  return {
    request: { query: CART_REMOVE, variables: { lineId } },
    ...(answer instanceof Error
      ? { error: answer }
      : {
          result: () => {
            calls.push(`remove ${lineId}`);
            return { data: { cartRemove: answer } };
          },
        }),
  };
}

function addition(id: string, quantity: number, answer: ReturnType<typeof cart> | string): MockedResponse {
  return {
    request: { query: CART_ADD, variables: { variantId: id, quantity } },
    delay: 0,
    result: () => {
      calls.push(`add ${id} × ${quantity}`);
      return typeof answer === 'string'
        ? { errors: [{ message: 'refused', extensions: { code: answer } }] }
        : { data: { cartAdd: answer } };
    },
  };
}

/** Core's calls were these, then the bag and its sizes asked for again (in either order). */
function askedAgainAfter(before: string[]): void {
  expect(calls.slice(0, before.length)).toEqual(before);
  expect(calls.slice(before.length).sort()).toEqual(['bag', 'sizes']);
}

/** An add Core never answered: the connection dropped. */
function additionLost(id: string, quantity: number): MockedResponse {
  return { request: { query: CART_ADD, variables: { variantId: id, quantity } }, error: new Error('offline') };
}

/** How high a button can be touched: its own height and the slop above and below. */
function touchHeight(element: ReturnType<typeof screen.getByRole>): number {
  const height = Number(StyleSheet.flatten(element.props.style)?.height ?? 0);
  const slop = element.props.hitSlop as Insets | number | undefined;
  if (typeof slop === 'number') return height + 2 * slop;
  return height + (slop?.top ?? 0) + (slop?.bottom ?? 0);
}

const onCheckout = jest.fn();
const onStartSwiping = jest.fn();
const onOpen = jest.fn();
const onSizeGuide = jest.fn();
const onMoveToCloset = jest.fn((_line: object) =>
  Promise.resolve<{ saved: boolean; count: number; name: string | null }>({
    saved: true,
    count: 1,
    name: 'Diwali looks',
  }),
);
/** The screen's Apollo client, for an add to bag made elsewhere in the app. */
const grabbed: { client?: ApolloClient } = {};
function GrabClient() {
  const client = useApolloClient();
  useEffect(() => {
    grabbed.client = client;
  }, [client]);
  return null;
}
const screenWith = (mocks: MockedResponse[] | HeldAnswers, visit = 1, cache = createCache()) => (
  // MockedProvider renders a single element only.
  <MockedProvider {...answersFrom(mocks)} cache={cache}>
    <>
      <GrabClient />
      <CartScreen
        visit={visit}
        onCheckout={onCheckout}
        onStartSwiping={onStartSwiping}
        onOpen={onOpen}
        onSizeGuide={onSizeGuide}
        onMoveToCloset={onMoveToCloset}
      />
    </>
  </MockedProvider>
);
const open = (mocks: MockedResponse[] | HeldAnswers) => render(screenWith(mocks));

// S-28: two pieces that can be bought and one whose size S sold out.
const shirtSpec: LineSpec = { id: 'l1', title: 'Grey Muse Casual Shirt', sizeChart: true };
const blazerSpec: LineSpec = {
  id: 'l2',
  title: 'Black Long Blazer',
  brand: 'Zara',
  size: 'S',
  pricePaise: 435_000,
};
const cardiganSpec: LineSpec = {
  id: 'l3',
  title: 'Harper Supersoft Cardigan',
  brand: 'Marks & Spencer',
  size: 'S',
  pricePaise: 119_900,
  inStock: false,
  sizes: [{ size: 'S', inStock: false }, { size: 'M' }, { size: 'L' }, { size: 'XL' }],
};
const shirt = line(shirtSpec);
const blazer = line(blazerSpec);
const cardigan = line(cardiganSpec);
/** The cardigan once changed to M: a new line, added at the bottom. */
const cardiganM = line({ ...cardiganSpec, id: 'l4', product: 'l3-p', size: 'M', inStock: true });

/** The card of the line whose piece is this title. */
const cardOf = (title: string) => {
  let node = screen.getByText(title);
  while (node.parent && !within(node).queryByRole('button', { name: `Remove ${title} from bag` })) node = node.parent;
  return within(node);
};

beforeEach(() => {
  jest.clearAllMocks();
  calls = [];
  grabbed.client = undefined;
});

describe('My Bag', () => {
  it('shows each piece with its brand, name, unit price, size and size chips, and the total in Checkout', async () => {
    const answers = heldAnswers([bag([shirt, blazer], 614_900), sizes([shirtSpec, blazerSpec])]);
    await open(answers);
    expect(screen.getByTestId('bag-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('Grey Muse Casual Shirt')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'My Bag' })).toBeTruthy();
    expect(screen.getByText('2 items')).toBeTruthy();
    expect(screen.getByText('Bonkers Corner')).toBeTruthy();
    expect(screen.getByText('Zara')).toBeTruthy();
    expect(screen.getByText('₹1,799')).toBeTruthy();
    expect(screen.getByText('₹4,350')).toBeTruthy();
    expect(screen.getByText('Size: M')).toBeTruthy();
    expect(screen.getByText('Size: S')).toBeTruthy();
    // No stepper, MRP or % off on a bag line.
    expect(screen.queryByRole('button', { name: 'One more' })).toBeNull();
    expect(screen.queryByLabelText('MRP ₹2,399')).toBeNull();
    expect(screen.queryByText('25% off')).toBeNull();

    const shirtCard = cardOf('Grey Muse Casual Shirt');
    expect(await shirtCard.findByRole('button', { name: 'M, selected' })).toBeTruthy();
    expect(shirtCard.getByRole('button', { name: 'Change size to L' })).toBeTruthy();
    expect(screen.getByText('₹6,149')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Checkout · ₹6,149' }));
    expect(onCheckout).toHaveBeenCalled();
  });

  it('greys a size sold out since it went in, and holds checkout until a size is picked (change 8)', async () => {
    await open([bag([shirt, blazer, cardigan], 734_800), sizes([shirtSpec, blazerSpec, cardiganSpec])]);
    expect(await screen.findByText('Size: S · not available')).toBeTruthy();
    expect(screen.getByLabelText('Sold out: Harper Supersoft Cardigan, size S')).toBeTruthy();
    expect(screen.getByText('SOLD OUT')).toBeTruthy();
    // The price stays as it was, under the cover.
    expect(screen.getByText('₹1,199')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Pick a size for 1 item' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Checkout/ })).toBeNull();
    // What can be bought, not Core's subtotal of every line (₹7,348).
    expect(screen.getByText('₹6,149')).toBeTruthy();
    // No banner and no "Not included" any more.
    expect(screen.queryByText(/sold out while/)).toBeNull();
    expect(screen.queryByText('Not included')).toBeNull();

    const card = cardOf('Harper Supersoft Cardigan');
    expect(await card.findByRole('button', { name: 'S, sold out' })).toBeDisabled();
    // The other sizes still work under the cover.
    expect(card.getByRole('button', { name: 'Change size to M' })).toBeEnabled();
  });

  it('changes a sold-out line to a size in stock: the new size in, then the old line out, and checkout opens (S-29)', async () => {
    const answers = heldAnswers(
      [
        bag([shirt, blazer, cardigan], 734_800),
        sizes([shirtSpec, blazerSpec, cardiganSpec]),
        addition('l3-p-m', 1, cart([shirt, blazer, cardigan, cardiganM], 854_700)),
        removal('l3', cart([shirt, blazer, cardiganM], 734_800)),
      ],
      ['CartAdd'],
    );
    await open(answers);
    await screen.findByText('Harper Supersoft Cardigan');
    const card = cardOf('Harper Supersoft Cardigan');
    await fireEvent.press(await card.findByRole('button', { name: 'Change size to M' }));

    // The new size shows at once; the total waits, dimmed, for Core.
    expect(screen.getByRole('button', { name: 'Checkout · ₹7,348' })).toBeDisabled();
    expect(screen.getByText('₹7,348').props.accessibilityState).toEqual({ busy: true });
    expect(screen.queryByText('Size: S · not available')).toBeNull();

    await act(async () => answers.release());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Checkout · ₹7,348' })).toBeEnabled());
    expect(calls).toEqual(['add l3-p-m × 1', 'remove l3']);
    expect(screen.queryByText('SOLD OUT')).toBeNull();
    expect(screen.getAllByText('Size: M')).toHaveLength(2);
    // Its old size stays dashed and struck; the new one is chosen.
    const changed = cardOf('Harper Supersoft Cardigan');
    expect(changed.getByRole('button', { name: 'M, selected' })).toBeTruthy();
    expect(changed.getByRole('button', { name: 'S, sold out' })).toBeDisabled();
    await fireEvent.press(screen.getByRole('button', { name: 'Checkout · ₹7,348' }));
    expect(onCheckout).toHaveBeenCalled();
  });

  it('keeps a line of 2 at 2 when its size changes', async () => {
    const twoSpec: LineSpec = { ...shirtSpec, quantity: 2 };
    const twoL = line({ ...twoSpec, id: 'l5', product: 'l1-p', size: 'L' });
    await open([
      bag([line(twoSpec)], 359_800),
      sizes([twoSpec]),
      addition('l1-p-l', 2, cart([line(twoSpec), twoL], 719_600)),
      removal('l1', cart([twoL], 359_800)),
    ]);
    expect(await screen.findByLabelText('Quantity 2')).toBeTruthy();
    await fireEvent.press(await screen.findByRole('button', { name: 'Change size to L' }));
    await waitFor(() => expect(calls).toEqual(['add l1-p-l × 2', 'remove l1']));
    expect(await screen.findByText('Size: L')).toBeTruthy();
    expect(screen.getByLabelText('Quantity 2')).toBeTruthy();
    expect(screen.getByText('2 items')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Checkout · ₹3,598' })).toBeEnabled();
  });

  it('leaves the line as it was, quantity and all, and says why when the new size is refused', async () => {
    const twoSpec: LineSpec = { ...shirtSpec, quantity: 2 };
    await open([
      bag([line(twoSpec)], 359_800),
      sizes([twoSpec]),
      addition('l1-p-l', 2, 'stock_unavailable'),
      ...bagAgain([line(twoSpec)], 359_800, [twoSpec]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Change size to L' }));
    expect(await screen.findByText('That size just sold out.')).toBeTruthy();
    // The old size was never taken out.
    await waitFor(() => askedAgainAfter(['add l1-p-l × 2']));
    expect(screen.getByText('Size: M')).toBeTruthy();
    expect(screen.getByLabelText('Quantity 2')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'M, selected' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Checkout · ₹3,598' })).toBeEnabled();
  });

  it('asks Core for the sizes again after a failed change, so the size that failed no longer offers itself', async () => {
    const lSoldOut: LineSpec = { ...shirtSpec, sizes: [{ size: 'S' }, { size: 'M' }, { size: 'L', inStock: false }] };
    await open([
      bag([shirt], 179_900),
      sizes([shirtSpec]),
      addition('l1-p-l', 1, 'stock_unavailable'),
      ...bagAgain([shirt], 179_900, [lSoldOut]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Change size to L' }));
    expect(await screen.findByText('That size just sold out.')).toBeTruthy();
    await waitFor(() => askedAgainAfter(['add l1-p-l × 1']));
    expect(await screen.findByRole('button', { name: 'L, sold out' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Change size to L' })).toBeNull();
  });

  it('never loses the piece when the connection drops: the old size stays, and nothing is taken out', async () => {
    const down = (query: typeof BAG | typeof BAG_SIZES): MockedResponse => ({
      request: { query },
      error: new Error('offline'),
    });
    await open([
      bag([shirt, blazer], 614_900),
      sizes([shirtSpec, blazerSpec]),
      additionLost('l1-p-l', 1),
      // Neither the check after the lost answer nor the refresh finds Core.
      down(BAG),
      down(BAG),
      down(BAG_SIZES),
    ]);
    await screen.findByText('Grey Muse Casual Shirt');
    await fireEvent.press(await cardOf('Grey Muse Casual Shirt').findByRole('button', { name: 'Change size to L' }));
    expect(
      await screen.findByText('We could not confirm the new size. Your old size is still in your bag.'),
    ).toBeTruthy();
    expect(calls).toEqual([]);
    expect(cardOf('Grey Muse Casual Shirt').getByText('Size: M')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Checkout · ₹6,149' })).toBeEnabled();
  });

  it("finishes the change when Core added the new size but its answer was lost: Core's bag says so", async () => {
    const shirtLSpec: LineSpec = { ...shirtSpec, id: 'l8', product: 'l1-p', size: 'L' };
    const shirtL = line(shirtLSpec);
    await open([
      bag([shirt], 179_900),
      sizes([shirtSpec]),
      additionLost('l1-p-l', 1),
      bag([shirt, shirtL], 359_800),
      removal('l1', cart([shirtL], 179_900)),
      sizes([shirtLSpec]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Change size to L' }));
    // Not both sizes, and not added a second time.
    await waitFor(() => expect(calls).toEqual(['remove l1']));
    expect(await screen.findByText('Size: L')).toBeTruthy();
    expect(screen.queryByText('Size: M')).toBeNull();
    expect(screen.getByText('1 item')).toBeTruthy();
  });

  it('says both sizes are in the bag when the old one could not be taken out', async () => {
    const shirtLSpec: LineSpec = { ...shirtSpec, id: 'l8', product: 'l1-p', size: 'L' };
    const both = [shirt, line(shirtLSpec)];
    await open([
      bag([shirt], 179_900),
      sizes([shirtSpec]),
      addition('l1-p-l', 1, cart(both, 359_800)),
      removal('l1', new Error('offline')),
      ...bagAgain(both, 359_800, [shirtSpec, shirtLSpec]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Change size to L' }));
    expect(
      await screen.findByText('Both sizes of Grey Muse Casual Shirt are in your bag. Remove the one you do not want.'),
    ).toBeTruthy();
    await waitFor(() => askedAgainAfter(['add l1-p-l × 1']));
    expect(screen.getByText('Size: M')).toBeTruthy();
    expect(screen.getByText('Size: L')).toBeTruthy();
    expect(screen.getByText('2 items')).toBeTruthy();
  });

  describe('how many of a size', () => {
    const TITLE = 'Grey Muse Casual Shirt';
    const more = () => screen.getByRole('button', { name: `One more ${TITLE}` });
    const less = () => screen.getByRole('button', { name: `One less ${TITLE}` });
    const quantity = (count: number) => screen.findByLabelText(`Quantity ${count}`);
    const of = (count: number) => line({ ...shirtSpec, quantity: count });
    /** Core sets the line's quantity, noted in `calls`. */
    const setTo = (count: number): MockedResponse => ({
      request: { query: CART_SET_QUANTITY, variables: { lineId: 'l1', quantity: count } },
      delay: 0,
      result: () => {
        calls.push(`set ${count}`);
        return { data: { cartSetQuantity: cart([of(count)], 179_900 * count) } };
      },
    });

    it('goes up and down, and the total and the count follow', async () => {
      const answers = heldAnswers([bag([shirt], 179_900), sizes([shirtSpec]), setTo(2), setTo(1)], ['CartSetQuantity']);
      await open(answers);
      expect(await quantity(1)).toBeTruthy();
      expect(less()).toBeDisabled(); // the cross takes a line out, never the stepper
      for (const step of [less(), more()]) expect(touchHeight(step)).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_DP);

      await fireEvent.press(more());
      // At once, before Core answers; checkout waits for Core.
      expect(screen.getByLabelText('Quantity 2')).toBeTruthy();
      expect(screen.getByText('₹1,799 each')).toBeTruthy();
      expect(screen.getByText('2 items')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Checkout · ₹3,598' })).toBeDisabled();
      await act(async () => answers.release());
      await waitFor(() => expect(screen.getByRole('button', { name: 'Checkout · ₹3,598' })).toBeEnabled());

      await fireEvent.press(less());
      await waitFor(() => expect(screen.getByRole('button', { name: 'Checkout · ₹1,799' })).toBeEnabled());
      expect(screen.queryByText('₹1,799 each')).toBeNull();
      expect(calls).toEqual(['set 2', 'set 1']);
    });

    it('sends quick taps one after another, and only the latest number asked for', async () => {
      // Core answers no number until every tap is in, however long the taps take. It would take 3 too,
      // so a 3 wrongly sent shows up in `calls`.
      const answers = heldAnswers(
        [bag([shirt], 179_900), sizes([shirtSpec]), setTo(2), setTo(3), setTo(4)],
        ['CartSetQuantity'],
      );
      await open(answers);
      await quantity(1);
      await fireEvent.press(more());
      await fireEvent.press(more());
      await fireEvent.press(more());
      expect(screen.getByLabelText('Quantity 4')).toBeTruthy();
      await act(async () => answers.release());
      await waitFor(() => expect(screen.getByRole('button', { name: 'Checkout · ₹7,196' })).toBeEnabled());
      // 3 was never sent: 4 was already wanted when Core answered 2.
      expect(calls).toEqual(['set 2', 'set 4']);
      expect(screen.getByLabelText('Quantity 4')).toBeTruthy();
    });

    it('stops at 5, and a line Core holds more of can only come down', async () => {
      const view = await open([bag([of(5)], 899_500), sizes([shirtSpec])]);
      await quantity(5);
      expect(more()).toBeDisabled();
      expect(less()).toBeEnabled();
      await view.unmount();
      await open([bag([of(8)], 1_439_200), sizes([shirtSpec])]);
      await quantity(8);
      expect(more()).toBeDisabled();
      expect(less()).toBeEnabled();
    });

    it("goes back to Core's number and says why when Core cannot be reached", async () => {
      await open([
        bag([shirt], 179_900),
        sizes([shirtSpec]),
        { request: setTo(2).request, error: new Error('offline') },
        bag([shirt], 179_900),
      ]);
      await quantity(1);
      await fireEvent.press(more());
      expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
      expect(await quantity(1)).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Checkout · ₹1,799' })).toBeEnabled();
    });

    it('holds the size chips, Move to closet and the cross until the number is in', async () => {
      const answers = heldAnswers([bag([shirt], 179_900), sizes([shirtSpec]), setTo(2)], ['CartSetQuantity']);
      await open(answers);
      const chip = () => screen.getByRole('button', { name: 'Change size to L' });
      await waitFor(() => expect(chip()).toBeEnabled());
      await fireEvent.press(more());
      expect(chip()).toBeDisabled();
      expect(screen.getByRole('button', { name: `Remove ${TITLE} from bag` })).toBeDisabled();
      expect(more()).toBeEnabled();
      await act(async () => answers.release());
      await waitFor(() => expect(chip()).toBeEnabled());
    });

    it('offers no stepper on a sold-out line, only how many it was', async () => {
      const goneSpec: LineSpec = { ...shirtSpec, quantity: 2, inStock: false };
      await open([bag([line(goneSpec)], 359_800), sizes([goneSpec])]);
      expect(await screen.findByText('Qty 2')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^One (more|less)/ })).toBeNull();
    });
  });

  it("disables every line's size chips while a size change is on its way", async () => {
    const shirtLSpec: LineSpec = { ...shirtSpec, id: 'l8', product: 'l1-p', size: 'L' };
    const answers = heldAnswers(
      [
        bag([shirt, blazer], 614_900),
        sizes([shirtSpec, blazerSpec]),
        addition('l1-p-l', 1, cart([shirt, blazer, line(shirtLSpec)], 794_800)),
        removal('l1', cart([blazer, line(shirtLSpec)], 614_900)),
      ],
      ['CartAdd'],
    );
    await open(answers);
    await screen.findByText('Black Long Blazer');
    const blazerChip = await cardOf('Black Long Blazer').findByRole('button', { name: 'Change size to M' });
    expect(blazerChip).toBeEnabled();
    expect(blazerChip).not.toHaveStyle({ opacity: 0.6 });
    await fireEvent.press(await cardOf('Grey Muse Casual Shirt').findByRole('button', { name: 'Change size to L' }));

    // Read and drawn as disabled, not a tap that silently does nothing.
    const waiting = cardOf('Black Long Blazer').getByRole('button', { name: 'Change size to M' });
    expect(waiting).toBeDisabled();
    expect(waiting).toHaveStyle({ opacity: 0.6 });
    expect(cardOf('Black Long Blazer').getByRole('button', { name: 'Change size to XL' })).toBeDisabled();
    expect(cardOf('Grey Muse Casual Shirt').getByRole('button', { name: 'Change size to XL' })).toBeDisabled();

    await act(async () => answers.release());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Checkout · ₹6,149' })).toBeEnabled());
    const again = cardOf('Black Long Blazer').getByRole('button', { name: 'Change size to M' });
    expect(again).toBeEnabled();
    expect(again).not.toHaveStyle({ opacity: 0.6 });
    expect(calls).toEqual(['add l1-p-l × 1', 'remove l1']);
  });

  it('says a size another line holds is already in the bag, and asks Core nothing', async () => {
    const shirtLSpec: LineSpec = { ...shirtSpec, id: 'l7', product: 'l1-p', size: 'L' };
    const removed = jest.fn(() => ({ data: { cartRemove: cart([]) } }));
    await open([
      bag([shirt, line(shirtLSpec)], 359_800),
      sizes([shirtSpec, shirtLSpec]),
      { request: { query: CART_REMOVE, variables: { lineId: 'l1' } }, result: removed },
    ]);
    // Only the M line offers L as "already in your bag"; the L line offers M the same way.
    const held = await screen.findAllByRole('button', { name: 'L, already in your bag' });
    expect(held).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'M, already in your bag' })).toHaveLength(1);
    await fireEvent.press(held[0]!);
    expect(screen.getByText('Size L is already in your bag.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(removed).not.toHaveBeenCalled();
  });

  it('does not show the bag loading again when an add to bag answers, and shows a new piece without chips until its sizes come', async () => {
    const kurtaSpec: LineSpec = { id: 'l9', title: 'Ajrakh Kurta', brand: 'Kalki', pricePaise: 255_000 };
    const kurta = line(kurtaSpec);
    const answers = heldAnswers(
      [
        bag([shirt], 179_900),
        sizes([shirtSpec]),
        addition('l9-p-m', 1, cart([shirt, kurta], 434_900)),
        sizes([shirtSpec, kurtaSpec]),
      ],
      [],
    );
    await open(answers);
    await screen.findByRole('button', { name: 'M, selected' });
    // The new piece's sizes wait until the bag has been seen without them.
    answers.hold('BagSizes');
    await act(async () => {
      await grabbed.client!.mutate({ mutation: CART_ADD, variables: { variantId: 'l9-p-m', quantity: 1 } });
    });
    expect(screen.queryByTestId('bag-loading')).toBeNull();
    expect(screen.getByText('Ajrakh Kurta')).toBeTruthy();
    // The shirt keeps its chips meanwhile; the kurta has none yet.
    expect(screen.getAllByRole('button', { name: 'M, selected' })).toHaveLength(1);
    await act(async () => answers.release());
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'M, selected' })).toHaveLength(2));
    expect(screen.queryByTestId('bag-loading')).toBeNull();
    expect(screen.getByRole('button', { name: 'Checkout · ₹4,349' })).toBeTruthy();
  });

  it('offers Size guide on a piece with a size chart, and opens its card there', async () => {
    await open([bag([shirt, blazer], 614_900), sizes([shirtSpec, blazerSpec])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Size guide' }));
    expect(onSizeGuide).toHaveBeenCalledWith('l1');
    // The blazer has no chart.
    expect(screen.getAllByRole('button', { name: 'Size guide' })).toHaveLength(1);
  });

  it('gives Size guide and Move to closet a touch target of at least 48', async () => {
    await open([bag([shirt], 179_900), sizes([shirtSpec])]);
    const sizeGuide = await screen.findByRole('button', { name: 'Size guide' });
    expect(touchHeight(sizeGuide)).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_DP);
    const move = screen.getByRole('button', { name: 'Move Grey Muse Casual Shirt to a closet' });
    expect(touchHeight(move)).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_DP);
  });

  it('moves a piece to a closet: saved there first, then out of the bag', async () => {
    await open([bag([shirt, blazer], 614_900), sizes([shirtSpec, blazerSpec]), removal('l2', cart([shirt], 179_900))]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Move Black Long Blazer to a closet' }));
    expect(onMoveToCloset).toHaveBeenCalledWith(expect.objectContaining({ id: 'l2' }));
    expect(await screen.findByText('Moved to Diwali looks')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Black Long Blazer')).toBeNull());
  });

  it('keeps the piece in the bag when nothing was saved', async () => {
    onMoveToCloset.mockResolvedValueOnce({ saved: false, count: 0, name: null });
    const removed = jest.fn(() => ({ data: { cartRemove: cart([shirt], 179_900) } }));
    await open([
      bag([shirt, blazer], 614_900),
      sizes([shirtSpec, blazerSpec]),
      { request: { query: CART_REMOVE, variables: { lineId: 'l2' } }, result: removed },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Move Black Long Blazer to a closet' }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(removed).not.toHaveBeenCalled();
    expect(screen.getByText('Black Long Blazer')).toBeTruthy();
  });

  it('takes a piece out at once, and brings it back with the reason when Core refuses', async () => {
    await open([
      bag([shirt, blazer], 614_900),
      sizes([shirtSpec, blazerSpec]),
      removal('l2', cart([shirt], 179_900)),
      removal('l1', new Error('offline')),
    ]);
    await screen.findByText('Black Long Blazer');
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Black Long Blazer from bag' }));
    expect(screen.queryByText('Black Long Blazer')).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Checkout · ₹1,799' })).toBeEnabled());
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Grey Muse Casual Shirt from bag' }));
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    expect(screen.getByText('Grey Muse Casual Shirt')).toBeTruthy();
  });

  it("opens a piece's own card from its photo", async () => {
    await open([bag([shirt, blazer], 614_900), sizes([shirtSpec, blazerSpec])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Open Black Long Blazer card' }));
    expect(onOpen).toHaveBeenCalledWith('l2');
  });

  it('treats a size whose stock Core does not track as available', async () => {
    const sareeSpec: LineSpec = { id: 'l4', title: 'Saree', inStock: null };
    await open([bag([line(sareeSpec)], 179_900), sizes([sareeSpec])]);
    await screen.findByText('Saree');
    expect(screen.queryByText('SOLD OUT')).toBeNull();
    expect(screen.getByRole('button', { name: 'Checkout · ₹1,799' })).toBeTruthy();
  });

  it('says a piece with no size left just sold out', async () => {
    const goneSpec: LineSpec = {
      ...cardiganSpec,
      sizes: [
        { size: 'S', inStock: false },
        { size: 'M', inStock: false },
      ],
    };
    await open([bag([line(goneSpec)], 119_900), sizes([goneSpec])]);
    expect(await screen.findByText('This piece just sold out.')).toBeTruthy();
    // No size can be picked: the bar asks for the line to go.
    expect(screen.getByRole('button', { name: 'Remove 1 sold-out item to check out' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /^Pick a size/ })).toBeNull();
  });

  it('asks for a sold-out line to be removed when other lines hold every size left', async () => {
    const cardiganMSpec: LineSpec = { ...cardiganSpec, id: 'l4', product: 'l3-p', size: 'M', inStock: true };
    const cardiganLSpec: LineSpec = { ...cardiganSpec, id: 'l5', product: 'l3-p', size: 'L', inStock: true };
    const sizesLeft: SizeSpec[] = [{ size: 'S', inStock: false }, { size: 'M' }, { size: 'L' }];
    const specs = [cardiganSpec, cardiganMSpec, cardiganLSpec].map((spec) => ({ ...spec, sizes: sizesLeft }));
    await open([bag(specs.map(line), 359_700), sizes(specs)]);
    expect(await screen.findByRole('button', { name: 'Remove 1 sold-out item to check out' })).toBeDisabled();
    // Its line still says which size went; the sizes left are held by the other two lines.
    expect(screen.getByText('Size: S · not available')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'M, already in your bag' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Change size to/ })).toBeNull();
  });

  it('asks for removal when one sold-out line cannot be fixed, though another could take a size', async () => {
    const goneSpec: LineSpec = {
      id: 'l9',
      title: 'Ajrakh Kurta',
      size: 'S',
      inStock: false,
      sizes: [{ size: 'S', inStock: false }],
    };
    await open([bag([shirt, cardigan, line(goneSpec)], 179_900), sizes([shirtSpec, cardiganSpec, goneSpec])]);
    expect(await screen.findByRole('button', { name: 'Remove 1 sold-out item to check out' })).toBeDisabled();
  });

  it('invites to start swiping when the bag is empty', async () => {
    await open([bag([]), sizes([])]);
    expect(await screen.findByText('Your bag is empty')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));
    expect(onStartSwiping).toHaveBeenCalled();
  });

  it('offers to try again when the bag cannot load', async () => {
    await open([
      { request: { query: BAG }, error: new Error('down') },
      sizes([]),
      bag([shirt], 179_900),
      // The bag that came back has a line BagSizes has not seen.
      sizes([shirtSpec]),
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Grey Muse Casual Shirt')).toBeTruthy();
  });

  it('asks Core again when the tab comes back into view', async () => {
    const mocks = [
      bag([shirt], 179_900),
      sizes([shirtSpec]),
      bag([shirt, blazer], 614_900),
      sizes([shirtSpec, blazerSpec]),
    ];
    const cache = createCache();
    const view = await render(screenWith(mocks, 1, cache));
    await screen.findByText('1 item');
    await view.rerender(screenWith(mocks, 2, cache));
    await waitFor(() => expect(screen.getByText('Black Long Blazer')).toBeTruthy());
    expect(await cardOf('Black Long Blazer').findByRole('button', { name: 'S, selected' })).toBeTruthy();
  });
});

describe('My Bag in each theme', () => {
  // S-28: the shirt line in M, its L held by a second line, and the cardigan whose S sold out.
  const shirtLSpec: LineSpec = { ...shirtSpec, id: 'l7', product: 'l1-p', size: 'L' };
  const soldOutBag = () => [
    bag([shirt, line(shirtLSpec), cardigan], 479_700),
    sizes([shirtSpec, shirtLSpec, cardiganSpec]),
  ];

  /** Opens the S-28 bag in a scheme, with the toast up (a tap on a size another line holds). */
  async function openSoldOut(scheme: ColorScheme) {
    const result = await renderInScheme(screenWith(soldOutBag()), scheme);
    await screen.findByText('Harper Supersoft Cardigan');
    await cardOf('Harper Supersoft Cardigan').findByRole('button', { name: 'S, sold out' });
    // Two lines share the shirt's title: the M line alone offers L as already in the bag.
    await fireEvent.press(screen.getByRole('button', { name: 'L, already in your bag' }));
    await screen.findByTestId('bag-notice');
    return result;
  }

  /** The S-29 bag, every line buyable, so the bar is Checkout. */
  async function openReady(scheme: ColorScheme) {
    const result = await renderInScheme(
      screenWith([bag([shirt, blazer], 614_900), sizes([shirtSpec, blazerSpec])]),
      scheme,
    );
    await screen.findByRole('button', { name: 'Checkout · ₹6,149' });
    await cardOf('Black Long Blazer').findByRole('button', { name: 'S, selected' });
    return result;
  }

  /** The tree once `opened` has drawn it, then unmounted. */
  async function treeOf(opened: Promise<{ toJSON: () => unknown; unmount: () => Promise<void> | void }>) {
    const result = await opened;
    const tree = result.toJSON() as HostTree;
    await result.unmount();
    return tree;
  }

  const blockedBar = () => screen.getByRole('button', { name: 'Pick a size for 1 item' });
  const moveOf = (title: string) => screen.getByRole('button', { name: `Move ${title} to a closet` });

  it('keeps the light page grey, the red ring and SOLD OUT pill with a white label, and the pale cover', async () => {
    await openSoldOut('light');
    expect(styleOf(screen.getByTestId('bag-screen')).backgroundColor).toBe(lightColors.surfaceSoft);
    expect(styleOf(screen.getByTestId('bag-footer')).backgroundColor).toBe('#F5F5F7');
    expect(styleOf(screen.getByTestId('bag-sold-out-ring')).borderColor).toBe('#C2413B');
    expect(styleOf(screen.getByTestId('bag-sold-out-badge')).backgroundColor).toBe('#C2413B');
    expect(styleOf(screen.getByText('SOLD OUT')).color).toBe('#FFFFFF');
    expect(styleOf(screen.getByTestId('bag-sold-out-cover')).backgroundColor).toBe('rgba(245, 245, 247, 0.7)');
    expect(styleOf(screen.getByTestId('bag-notice')).backgroundColor).toBe(lightColors.toast);
    expect(styleOf(screen.getByText('Size L is already in your bag.')).color).toBe('#FFFFFF');
  });

  it('draws the S-28 bag in dark: ink page and footer, card-colour lines, a red ring and pill with an ink label', async () => {
    const result = await openSoldOut('dark');
    expect(styleOf(screen.getByTestId('bag-screen')).backgroundColor).toBe('#0E0B09');
    expect(styleOf(screen.getByTestId('bag-footer')).backgroundColor).toBe('#0E0B09');
    for (const card of screen.getAllByTestId('bag-line')) expect(styleOf(card).backgroundColor).toBe('#1A1512');

    expect(styleOf(screen.getByTestId('bag-sold-out-ring')).borderColor).toBe('#E8605A');
    expect(styleOf(screen.getByTestId('bag-sold-out-badge')).backgroundColor).toBe('#E8605A');
    expect(styleOf(screen.getByText('SOLD OUT')).color).toBe('#17120E');
    expect(styleOf(screen.getByTestId('bag-sold-out-cover')).backgroundColor).toBe('rgba(14, 11, 9, 0.62)');

    // Move to closet: #241D19 with paper text and icon (dark.md conflicts 5, 6 and 11).
    const move = moveOf('Harper Supersoft Cardigan');
    expect(styleOf(move).backgroundColor).toBe('#241D19');
    expect(styleOf(within(move).getByText('Move to closet')).color).toBe('#FFFCE3');

    // The blocked bar (dark.md conflict 12).
    expect(styleOf(blockedBar()).backgroundColor).toBe('#241D19');
    expect(styleOf(within(blockedBar()).getByText('Pick a size for 1 item')).color).toBe('#B5AA9C');

    // The toast: rgba(58, 48, 42, 0.96) with paper text, not the ink label of a brand fill.
    expect(styleOf(screen.getByTestId('bag-notice')).backgroundColor).toBe('rgba(58, 48, 42, 0.96)');
    expect(styleOf(screen.getByText('Size L is already in your bag.')).color).toBe('#FFFCE3');

    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('changes every colour of the S-28 bag between light and dark', async () => {
    const light = await treeOf(openSoldOut('light'));
    const dark = await treeOf(openSoldOut('dark'));
    expect(diffColours(light, dark)).toEqual([]);
  });

  it('draws the S-29 bag in dark with an amber Checkout bar, and changes every colour', async () => {
    const result = await openReady('dark');
    const checkout = screen.getByRole('button', { name: 'Checkout · ₹6,149' });
    expect(styleOf(checkout).backgroundColor).toBe('#FAB62A');
    expect(styleOf(within(checkout).getByText('Checkout · ₹6,149')).color).toBe('#17120E');
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();

    const light = await treeOf(openReady('light'));
    const dark = await treeOf(openReady('dark'));
    expect(diffColours(light, dark)).toEqual([]);
  });
});
