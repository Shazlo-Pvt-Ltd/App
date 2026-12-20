import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { BAG, CART_REMOVE, CART_SET_QUANTITY } from '../api/bag';
import { CartScreen } from '../screens/CartScreen';

beforeAll(() => {
  initI18n();
});

interface LineSpec {
  id: string;
  title: string;
  quantity: number;
  size?: string;
  pricePaise?: number;
  mrpPaise?: number;
  inStock?: boolean | null;
}

function line({ id, title, quantity, size = 'M', pricePaise = 179_900, mrpPaise = 239_900, inStock = true }: LineSpec) {
  return {
    __typename: 'CartLine',
    id,
    quantity,
    variant: { __typename: 'Variant', id: `${id}-v`, size, pricePaise, mrpPaise, inStock },
    product: {
      __typename: 'Product',
      id: `${id}-p`,
      title,
      brandName: 'Bonkers Corner',
      vendor: { __typename: 'Vendor', id: 'v1', name: 'Store' },
      images: [{ __typename: 'ProductImage', url: `https://img.example/${id}.jpg`, position: 0 }],
      minPricePaise: pricePaise,
      buyable: true,
      externalUrl: null,
    },
  };
}

const cart = (lines: ReturnType<typeof line>[], subtotalPaise: number) => ({
  __typename: 'Cart',
  subtotalPaise,
  lines,
});

const bag = (lines: ReturnType<typeof line>[], subtotalPaise: number): MockedResponse => ({
  request: { query: BAG },
  result: { data: { cart: cart(lines, subtotalPaise) } },
});

function setQuantity(
  lineId: string,
  quantity: number,
  answer: ReturnType<typeof cart> | Error,
  delay = 0,
): MockedResponse {
  return {
    request: { query: CART_SET_QUANTITY, variables: { lineId, quantity } },
    delay,
    ...(answer instanceof Error ? { error: answer } : { result: { data: { cartSetQuantity: answer } } }),
  };
}

function removal(lineId: string, answer: ReturnType<typeof cart> | Error): MockedResponse {
  return {
    request: { query: CART_REMOVE, variables: { lineId } },
    ...(answer instanceof Error ? { error: answer } : { result: { data: { cartRemove: answer } } }),
  };
}

const onCheckout = jest.fn();
const onStartSwiping = jest.fn();
const onOpen = jest.fn();
const onMoveToCloset = jest.fn((_line: object) =>
  Promise.resolve<{ saved: boolean; count: number; name: string | null }>({
    saved: true,
    count: 1,
    name: 'Diwali looks',
  }),
);
const screenWith = (mocks: MockedResponse[], visit = 1, cache = createCache()) => (
  <MockedProvider mocks={mocks} cache={cache}>
    <CartScreen
      visit={visit}
      onCheckout={onCheckout}
      onStartSwiping={onStartSwiping}
      onOpen={onOpen}
      onMoveToCloset={onMoveToCloset}
    />
  </MockedProvider>
);
const open = (mocks: MockedResponse[]) => render(screenWith(mocks));

const shirt = line({ id: 'l1', title: 'Grey Muse Casual Shirt', quantity: 2 });
const blazer = line({
  id: 'l2',
  title: 'Black Long Blazer',
  quantity: 1,
  size: 'S',
  pricePaise: 435_000,
  mrpPaise: 579_900,
});

beforeEach(() => jest.clearAllMocks());

describe('My Bag', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(bag([shirt, blazer], 794_800))]);
    expect(screen.getByTestId('bag-loading')).toBeTruthy();
  });

  it("shows each piece with its size, line price, MRP and % off, the count, and Core's subtotal", async () => {
    await open([bag([shirt, blazer], 794_800)]);
    expect(await screen.findByText('Grey Muse Casual Shirt')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'My Bag' })).toBeTruthy();
    expect(screen.getByText('3 items')).toBeTruthy();
    expect(screen.getByText('₹3,598')).toBeTruthy();
    expect(screen.getByLabelText('MRP ₹4,798')).toBeTruthy();
    expect(screen.getByText('₹1,799 each')).toBeTruthy();
    expect(screen.getByText('Size: M')).toBeTruthy();
    expect(screen.getByText('Size: S')).toBeTruthy();
    expect(screen.getByText('₹7,948')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Checkout' }));
    expect(onCheckout).toHaveBeenCalled();
  });

  it('shows a new quantity at once, keeps it once Core agrees, and dims the subtotal meanwhile', async () => {
    const updated = cart([{ ...shirt, quantity: 3 }, blazer], 974_700);
    // Core answers late enough that the in-between state is seen even on a busy machine.
    await open([bag([shirt, blazer], 794_800), setQuantity('l1', 3, updated, 300)]);
    await screen.findByText('3 items');
    await fireEvent.press(screen.getAllByRole('button', { name: 'One more' })[0]!);
    expect(screen.getByText('4 items')).toBeTruthy();
    expect(screen.getByText('₹5,397')).toBeTruthy();
    expect(screen.getByText('₹7,948').props.accessibilityState).toEqual({ busy: true });
    expect(await screen.findByText('₹9,747')).toBeTruthy();
    expect(screen.getByText('4 items')).toBeTruthy();
  });

  it('puts the quantity back and says why when Core refuses', async () => {
    await open([bag([shirt], 359_800), setQuantity('l1', 3, new Error('offline'))]);
    await screen.findByText('2 items');
    await fireEvent.press(screen.getByRole('button', { name: 'One more' }));
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    expect(screen.getByText('2 items')).toBeTruthy();
    // The line's price and the subtotal are both back to two of them.
    expect(screen.getAllByText('₹3,598')).toHaveLength(2);
  });

  it('keeps the newest quantity on screen when an older answer comes back first', async () => {
    const atThree = cart([{ ...shirt, quantity: 3 }], 539_700);
    const atFour = cart([{ ...shirt, quantity: 4 }], 719_600);
    await open([bag([shirt], 359_800), setQuantity('l1', 3, atThree, 10), setQuantity('l1', 4, atFour, 300)]);
    await screen.findByText('2 items');
    await fireEvent.press(screen.getByRole('button', { name: 'One more' }));
    await fireEvent.press(screen.getByRole('button', { name: 'One more' }));
    // The first answer (3) is in: its subtotal shows, but the screen keeps the newest quantity, 4.
    expect(await screen.findByText('₹5,397')).toBeTruthy();
    expect(screen.getByText('4 items')).toBeTruthy();
    // The second answer (4) arrives: the subtotal joins the line's price at four of them.
    await waitFor(() => expect(screen.getAllByText('₹7,196')).toHaveLength(2));
    expect(screen.getByText('4 items')).toBeTruthy();
  });

  it('goes from 1 to 5 and no further, and not below 1', async () => {
    const atFive = line({ id: 'l9', title: 'Cardigan', quantity: 5 });
    const atOne = line({ id: 'l8', title: 'Blazer', quantity: 1 });
    await open([bag([atFive, atOne], 1)]);
    await screen.findByText('Cardigan');
    const more = screen.getAllByRole('button', { name: 'One more' });
    const less = screen.getAllByRole('button', { name: 'One less' });
    expect(more[0]!.props.accessibilityState).toMatchObject({ disabled: true });
    expect(less[1]!.props.accessibilityState).toMatchObject({ disabled: true });
    expect(more[1]!.props.accessibilityState).toMatchObject({ disabled: false });
  });

  it('moves a piece to a closet: saved there first, then out of the bag', async () => {
    await open([bag([shirt, blazer], 794_800), removal('l2', cart([shirt], 359_800))]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Move Black Long Blazer to a closet' }));
    expect(onMoveToCloset).toHaveBeenCalledWith(expect.objectContaining({ id: 'l2' }));
    expect(await screen.findByText('Moved to Diwali looks')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Black Long Blazer')).toBeNull());
  });

  it('keeps the piece in the bag when nothing was saved', async () => {
    onMoveToCloset.mockResolvedValueOnce({ saved: false, count: 0, name: null });
    const removed = jest.fn(() => ({ data: { cartRemove: cart([shirt], 359_800) } }));
    await open([
      bag([shirt, blazer], 794_800),
      { request: { query: CART_REMOVE, variables: { lineId: 'l2' } }, result: removed },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Move Black Long Blazer to a closet' }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(removed).not.toHaveBeenCalled();
    expect(screen.getByText('Black Long Blazer')).toBeTruthy();
  });

  it('takes a piece out at once, and brings it back with the reason when Core refuses', async () => {
    await open([
      bag([shirt, blazer], 794_800),
      removal('l2', cart([shirt], 359_800)),
      removal('l1', new Error('offline')),
    ]);
    await screen.findByText('Black Long Blazer');
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Black Long Blazer from bag' }));
    expect(screen.queryByText('Black Long Blazer')).toBeNull();
    expect(await screen.findByText('₹3,598')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Grey Muse Casual Shirt from bag' }));
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    expect(screen.getByText('Grey Muse Casual Shirt')).toBeTruthy();
  });

  it('marks a size sold out since it went in, and blocks checkout until it is removed', async () => {
    const goneL = line({ id: 'l3', title: 'Grey Muse Casual Shirt', quantity: 1, size: 'L', inStock: false });
    await open([bag([blazer, goneL], 614_900)]);
    expect(await screen.findByText('1 item sold out while it was in your bag')).toBeTruthy();
    expect(screen.getByLabelText('Sold out: Grey Muse Casual Shirt, size L')).toBeTruthy();
    expect(screen.getByText('SOLD OUT')).toBeTruthy();
    expect(screen.getByText('Not included')).toBeTruthy();
    expect(screen.getByText('Size L just sold out.')).toBeTruthy();
    expect(screen.getByText('Sort out 1 sold-out item to check out')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Checkout' })).toBeNull();
    // Core's subtotal, as sent (decided 2026-12-16).
    expect(screen.getByText('₹6,149')).toBeTruthy();
  });

  it("opens a piece's own card from its photo", async () => {
    await open([bag([shirt, blazer], 794_800)]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Open Black Long Blazer card' }));
    expect(onOpen).toHaveBeenCalledWith('l2');
  });

  it('treats a size whose stock Core does not track as available', async () => {
    await open([bag([line({ id: 'l4', title: 'Saree', quantity: 1, inStock: null })], 179_900)]);
    await screen.findByText('Saree');
    expect(screen.queryByText('SOLD OUT')).toBeNull();
    expect(screen.getByRole('button', { name: 'Checkout' })).toBeTruthy();
  });

  it('invites to start swiping when the bag is empty', async () => {
    await open([bag([], 0)]);
    expect(await screen.findByText('Your bag is empty')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));
    expect(onStartSwiping).toHaveBeenCalled();
  });

  it('offers to try again when the bag cannot load', async () => {
    await open([{ request: { query: BAG }, error: new Error('down') }, bag([shirt], 359_800)]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Grey Muse Casual Shirt')).toBeTruthy();
  });

  it('asks Core again when the tab comes back into view', async () => {
    const mocks = [bag([shirt], 359_800), bag([shirt, blazer], 794_800)];
    const cache = createCache();
    const view = await render(screenWith(mocks, 1, cache));
    await screen.findByText('2 items');
    await view.rerender(screenWith(mocks, 2, cache));
    await waitFor(() => expect(screen.getByText('Black Long Blazer')).toBeTruthy());
  });
});
