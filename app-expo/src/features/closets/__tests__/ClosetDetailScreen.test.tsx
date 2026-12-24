import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { FlashList } from '@shopify/flash-list';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import type { ReactElement } from 'react';
import { Alert, Dimensions, Linking, Text, type AlertButton } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import type { ClosetQuery, ClosetsQuery } from '../../../infrastructure/graphql/gql/graphql';
import { initI18n } from '../../../lib/i18n';
import { CLOSET, CLOSET_ADD_TO_CART, CLOSET_LEAVE, CLOSET_REMOVE_ITEM } from '../api/closet';
import { CLOSETS } from '../api/closets';
import { CLOSET_DELETE, CLOSET_RENAME } from '../api/closetManage';
import { ClosetDetailScreen } from '../screens/ClosetDetailScreen';
import { ClosetPieceScreen } from '../screens/ClosetPieceScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import {
  darkColors,
  diffColours,
  findLightOnlyColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';

// The real FlashList draws the grid; the stand-in also records the props Masonry gave it.
jest.mock('@shopify/flash-list', () => {
  const actual = jest.requireActual('@shopify/flash-list');
  const { createElement } = jest.requireActual('react');
  return {
    __esModule: true,
    ...actual,
    FlashList: jest.fn((props: object) => createElement(actual.FlashList, props)),
  };
});

beforeAll(() => {
  initI18n();
});

const member = (id: string, firstName: string, role: string) => ({ __typename: 'ClosetMember', id, firstName, role });
const variant = (id: string, size: string | null, inStock = true, pricePaise = 99_900) => ({
  __typename: 'Variant',
  id,
  size,
  pricePaise,
  mrpPaise: 149_900,
  inStock,
});

function product(id: string, title: string, variants: object[], overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Product',
    id,
    title,
    brandName: 'Kalki Studio',
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Kalki Studio' },
    images: [{ __typename: 'ProductImage', url: `https://img.example/${id}.jpg`, position: 0 }],
    variants,
    minPricePaise: 99_900,
    buyable: true,
    externalUrl: null,
    shareUrl: `https://www.shazlo.store/p/${id}`,
    // As Core sends a piece with under 3 approved reviews and no size chart.
    rating: null,
    sizeChart: null,
    ...overrides,
  };
}

const rated = {
  rating: { __typename: 'Rating', average: 4.6, count: 4000 },
  sizeChart: {
    __typename: 'SizeChart',
    sizeGroup: 'tops',
    unit: 'cm',
    columns: ['chest', 'shoulder', 'sleeve', 'length'],
    rows: [
      { __typename: 'SizeChartRow', size: 'S', values: [91.5, 38, 60, 106.5] },
      { __typename: 'SizeChartRow', size: 'M', values: [96.5, 40, 61, null] },
    ],
    photoUrl: null,
  },
};

const entry = (piece: object, addedBy: { id: string; firstName: string } | null) => ({
  __typename: 'ClosetEntry',
  addedAt: '2026-12-17T10:00:00Z',
  addedBy: addedBy && { __typename: 'ClosetPerson', ...addedBy },
  product: piece,
});

const shorts = product('p1', 'Denim Boyfriend Shorts', [variant('p1-one', null)]);
// Size M costs more than the cheapest, as the design's ₹999 + ₹2,550 = ₹3,549.
const kurta = product(
  'p2',
  'Ajrakh Block-Print Kurta',
  [variant('p2-s', 'S'), variant('p2-m', 'M', true, 255_000)],
  rated,
);
const dupatta = product('p3', 'Bandhani Silk Dupatta', [variant('p3-one', null, false)]);
const scraped = product('p4', 'Chanderi Anarkali', [variant('p4-one', null)], {
  buyable: false,
  externalUrl: 'https://label.example/anarkali',
});

const owner = member('me', 'Riya', 'OWNER');
const priya = member('u2', 'Priya', 'EDITOR');
const neha = member('u3', 'Neha', 'EDITOR');

function closet(overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Closet',
    id: 'c1',
    name: 'Diwali looks',
    itemCount: 4,
    members: [owner, priya, neha],
    entries: [
      entry(shorts, { id: 'me', firstName: 'Riya' }),
      entry(kurta, { id: 'u2', firstName: 'Priya' }),
      entry(dupatta, null),
      entry(scraped, { id: 'u3', firstName: 'Neha' }),
    ],
    ...overrides,
  };
}

const answer = (value: object | null, meId = 'me'): MockedResponse => ({
  request: { query: CLOSET, variables: { id: 'c1' } },
  result: { data: { me: { __typename: 'Me', id: meId }, closet: value } },
});
const closetsList: MockedResponse = {
  request: { query: CLOSETS },
  result: { data: { me: { __typename: 'Me', id: 'me' }, closets: [] } },
};
const addShorts: MockedResponse = {
  request: { query: CLOSET_ADD_TO_CART, variables: { closetId: 'c1', productIds: ['p1'] } },
  result: { data: { closetAddToCart: { __typename: 'Cart', subtotalPaise: 99_900 } } },
};

const handlers = {
  onBack: jest.fn(),
  onOpenPiece: jest.fn(),
  onShare: jest.fn(),
  onLeft: jest.fn(),
  onDeleted: jest.fn(),
  onAddedToBag: jest.fn(),
};
const added = { ok: true, message: 'Added to your bag' };
const addVariant = jest.fn(async (_variantId: string) => added);
const EMPTY_BAG: ReadonlySet<string> = new Set();

/**
 * Opens the closet with these sizes in the bag; `setBag` changes them while it is open. The cache can
 * come filled. `goElsewhere` takes the screen away, as going back does, and keeps the app's client.
 */
async function open(
  mocks: MockedResponse[] | HeldAnswers,
  bagVariantIds: ReadonlySet<string> = EMPTY_BAG,
  cache = createCache(),
) {
  const tree = (bag: ReadonlySet<string>, shown = true) => (
    <MockedProvider {...answersFrom(mocks)} cache={cache}>
      {shown ? (
        <ClosetDetailScreen closetId="c1" {...handlers} addVariant={addVariant} bagVariantIds={bag} />
      ) : (
        <Text>Elsewhere</Text>
      )}
    </MockedProvider>
  );
  const view = await render(tree(bagVariantIds));
  return {
    cache,
    setBag: (bag: ReadonlySet<string>) => view.rerender(tree(bag)),
    goElsewhere: () => view.rerender(tree(bagVariantIds, false)),
  };
}

/** Each photo drawn, by its address, with the key that clears a recycled cell before it loads. */
function photoKeys(): Record<string, unknown> {
  const photos = screen.container.queryAll(
    (node) => Array.isArray(node.props.source) && typeof node.props.source[0]?.uri === 'string',
  );
  return Object.fromEntries(photos.map((node) => [node.props.source[0].uri, node.props.recyclingKey]));
}

function answerAlert(text: string) {
  const buttons = (jest.mocked(Alert.alert).mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
  buttons.find((button) => button.text === text)?.onPress?.();
}

/** The Pick sizes sheet: its button can read the same as the footer's behind it. */
const sheet = () => within(screen.getByTestId('sizes-sheet'));
/** The More options sheet: its title is the closet's name, as is the screen's header behind it. */
const options = () => within(screen.getByTestId('closet-options'));
const renameSheet = () => within(screen.getByTestId('rename-closet-sheet'));

async function openOptions() {
  await fireEvent.press(await screen.findByRole('button', { name: 'More options' }));
}

function lastFlashListProps(): Record<string, unknown> {
  const calls = jest.mocked(FlashList).mock.calls as unknown as [Record<string, unknown>][];
  const last = calls.at(-1);
  if (!last) throw new Error('FlashList was not rendered');
  return last[0];
}

beforeEach(() => {
  jest.clearAllMocks();
  // Drops answers queued by a test that stopped early.
  addVariant.mockReset();
  addVariant.mockResolvedValue(added);
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
});

describe('Closet detail', () => {
  it('shows who is in it and each piece as designed, with who added it', async () => {
    const answers = heldAnswers([answer(closet())]);
    await open(answers);
    expect(screen.getByTestId('closet-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('You, Priya and Neha')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toBeTruthy();
    expect(screen.getByText('Invite')).toBeTruthy();
    expect(screen.getByText('4 items')).toBeTruthy();
    expect(screen.getByText('Denim Boyfriend Shorts')).toBeTruthy();
    expect(screen.getAllByText('Kalki Studio').length).toBe(4);
    expect(screen.getAllByText('₹999').length).toBeGreaterThan(0);
    // A box shows its price alone: no MRP and no "% off".
    expect(screen.queryByText('₹1,499')).toBeNull();
    expect(screen.queryByText('33% off')).toBeNull();
    expect(screen.getByText('Added by you')).toBeTruthy();
    expect(screen.getByText('Added by Priya')).toBeTruthy();
    expect(screen.getByText('Added by someone who left')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Open Ajrakh Block-Print Kurta card' }));
    expect(handlers.onOpenPiece).toHaveBeenCalledWith('p2');
    await fireEvent.press(screen.getByRole('button', { name: 'You, Priya and Neha. Share this closet' }));
    expect(handlers.onShare).toHaveBeenCalled();
  });

  it("keys each photo to its piece, so a recycled cell never shows the last piece's photo", async () => {
    await open([answer(closet())]);
    await screen.findByText('Denim Boyfriend Shorts');
    expect(photoKeys()).toEqual({
      'https://img.example/p1.jpg': 'p1',
      'https://img.example/p2.jpg': 'p2',
      'https://img.example/p3.jpg': 'p3',
      'https://img.example/p4.jpg': 'p4',
    });
  });

  it('lays the pieces out in two staggered columns, left then right, at the design heights', async () => {
    await open([answer(closet())]);
    await screen.findByText('Denim Boyfriend Shorts');
    expect(screen.getByTestId('closet-grid')).toBeTruthy();
    expect(lastFlashListProps()).toEqual(
      expect.objectContaining({ masonry: true, numColumns: 2, optimizeItemArrangement: false }),
    );
    const column = (Dimensions.get('window').width - 32 - 12) / 2;
    const photo = (title: string) => screen.getByRole('button', { name: `Open ${title} card` });
    expect(photo('Denim Boyfriend Shorts')).toHaveStyle({ height: Math.round((column * 200) / 173) });
    expect(photo('Ajrakh Block-Print Kurta')).toHaveStyle({ height: Math.round((column * 186) / 173) });
    expect(photo('Bandhani Silk Dupatta')).toHaveStyle({ height: Math.round((column * 180) / 173) });
    expect(photo('Chanderi Anarkali')).toHaveStyle({ height: Math.round((column * 214) / 173) });
  });

  it('offers no choosing of a piece that is sold out, or sold on the label site', async () => {
    await open([answer(closet())]);
    await screen.findByText('Bandhani Silk Dupatta');
    expect(screen.getByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Select Bandhani Silk Dupatta' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Select Chanderi Anarkali' })).toBeNull();
  });

  it('keeps Select all until every piece that can be added is ticked, then offers Clear', async () => {
    await open([answer(closet())]);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' }));
    expect(screen.getByText('4 items · 1 selected')).toBeTruthy();
    expect(screen.getByTestId('chosen-p1')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Select all' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Clear' })).toBeNull();

    await fireEvent.press(screen.getByRole('checkbox', { name: 'Select Ajrakh Block-Print Kurta' }));
    expect(screen.getByText('4 items · 2 selected')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('4 items')).toBeTruthy();
    expect(screen.queryByTestId('chosen-p1')).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('4 items · 2 selected')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  it('adds a chosen one-size piece through the closet, then goes to the bag', async () => {
    await open([answer(closet()), addShorts]);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' }));
    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Added 1 to your bag')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Add \d to bag/ })).toBeNull();
    expect(addVariant).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('asks a size for pieces that have several, with the money total, before adding them all', async () => {
    await open([answer(closet()), addShorts]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag · ₹1,998' }));

    expect(screen.getByRole('header', { name: 'Pick sizes' })).toBeTruthy();
    expect(sheet().getByRole('button', { name: 'Add 2 to bag' })).toBeDisabled();
    await fireEvent.press(sheet().getByRole('radio', { name: 'Select M' }));
    // The shorts at ₹999 and size M at ₹2,550.
    await fireEvent.press(sheet().getByRole('button', { name: 'Add 2 to bag · ₹3,549' }));

    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(addVariant).toHaveBeenCalledWith('p2-m');
  });

  it('still goes to the bag when only some went in, and says why the rest did not', async () => {
    addVariant.mockResolvedValueOnce({ ok: false, message: 'That size just sold out.' });
    await open([answer(closet()), addShorts]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag · ₹1,998' }));
    await fireEvent.press(sheet().getByRole('radio', { name: 'Select S' }));
    await fireEvent.press(sheet().getByRole('button', { name: 'Add 2 to bag · ₹1,998' }));
    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(Alert.alert).toHaveBeenCalledWith('Added 1 to your bag', '1 could not be added: That size just sold out.');
  });

  it('stays and says why when nothing went in', async () => {
    addVariant.mockResolvedValueOnce({ ok: false, message: 'That size just sold out.' });
    await open([answer(closet())]);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Select Ajrakh Block-Print Kurta' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' }));
    await fireEvent.press(sheet().getByRole('radio', { name: 'Select S' }));
    await fireEvent.press(sheet().getByRole('button', { name: 'Add 1 to bag · ₹999' }));
    expect(await screen.findByText('That size just sold out.')).toBeTruthy();
    expect(handlers.onAddedToBag).not.toHaveBeenCalled();
    expect(screen.getByText('4 items · 1 selected')).toBeTruthy();
  });

  it('offers no tick for a one-size piece in the bag already, and Select all passes it by', async () => {
    await open([answer(closet())], new Set(['p1-one']));
    await screen.findByText('Denim Boyfriend Shorts');
    expect(screen.queryByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Select all' }));
    expect(screen.getByText('4 items · 1 selected')).toBeTruthy();
    expect(screen.queryByTestId('chosen-p1')).toBeNull();
    // Only the kurta is counted: the shorts cannot go in again.
    expect(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeTruthy();
  });

  it('offers no size that is in the bag already, and adds the rest without the piece in it', async () => {
    await open([answer(closet())], new Set(['p1-one', 'p2-s']));
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    // Only the kurta goes in: the shorts are in the bag already, so they are not ticked or counted.
    await fireEvent.press(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' }));

    const sizes = screen.getByLabelText('Size for Ajrakh Block-Print Kurta');
    expect(within(sizes).getByRole('radio', { name: 'S, in your bag' })).toBeDisabled();
    expect(sheet().getByRole('button', { name: 'Add 1 to bag' })).toBeDisabled();
    await fireEvent.press(within(sizes).getByRole('radio', { name: 'Select M' }));
    await fireEvent.press(sheet().getByRole('button', { name: 'Add 1 to bag · ₹2,550' }));

    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(addVariant).toHaveBeenCalledWith('p2-m');
    // Nothing ticked was left out, so there is nothing to tell.
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('passes by a sized piece with no size left outside the bag, so Pick sizes can always be finished', async () => {
    // S sold out and M in the bag; a Free Size stole in the bag. Neither has a size left to pick.
    const mulmul = product('p5', 'Mulmul Kurta', [variant('p5-s', 'S', false), variant('p5-m', 'M')]);
    const stole = product('p6', 'Silk Stole', [variant('p6-free', 'Free Size')]);
    await open(
      [
        answer(
          closet({
            itemCount: 4,
            entries: [entry(shorts, null), entry(mulmul, null), entry(stole, null), entry(kurta, null)],
          }),
        ),
        addShorts,
      ],
      new Set(['p5-m', 'p6-free']),
    );
    await screen.findByText('Mulmul Kurta');
    expect(screen.queryByRole('checkbox', { name: 'Select Mulmul Kurta' })).toBeNull();
    expect(screen.queryByRole('checkbox', { name: 'Select Silk Stole' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Select all' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 2 to bag · ₹1,998' }));

    // Only the Ajrakh kurta is asked about, and its size can be picked.
    expect(sheet().getByLabelText('Size for Ajrakh Block-Print Kurta')).toBeTruthy();
    expect(sheet().queryByLabelText('Size for Mulmul Kurta')).toBeNull();
    expect(sheet().queryByLabelText('Size for Silk Stole')).toBeNull();
    await fireEvent.press(sheet().getByRole('radio', { name: 'Select M' }));
    await fireEvent.press(sheet().getByRole('button', { name: 'Add 2 to bag · ₹3,549' }));

    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(addVariant).toHaveBeenCalledWith('p2-m');
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('leaves out a piece ticked before it went in the bag, and says so in a dialog that stays', async () => {
    // No closetAddToCart answer: asking Core for the shorts would fail the add.
    const { setBag } = await open([answer(closet())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: 'Add 2 to bag · ₹1,998' })).toBeTruthy();
    await setBag(new Set(['p1-one']));
    expect(screen.getByText('4 items · 1 selected')).toBeTruthy();
    expect(screen.queryByTestId('chosen-p1')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' }));
    await fireEvent.press(sheet().getByRole('radio', { name: 'Select S' }));
    await fireEvent.press(sheet().getByRole('button', { name: 'Add 1 to bag · ₹999' }));

    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(addVariant).toHaveBeenCalledWith('p2-s');
    // Told in the dialog, which outlives this screen, not in a notice that goes with it.
    expect(Alert.alert).toHaveBeenCalledWith('Added 1 to your bag', 'Denim Boyfriend Shorts is already in your bag.');
    expect(screen.queryByText('Denim Boyfriend Shorts is already in your bag.')).toBeNull();
  });

  it('adds at once, with no sizes to ask, when the sized piece ticked has every size left in the bag', async () => {
    const { setBag } = await open([answer(closet()), addShorts]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    await setBag(new Set(['p2-s', 'p2-m']));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' }));
    expect(screen.queryByRole('header', { name: 'Pick sizes' })).toBeNull();

    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(addVariant).not.toHaveBeenCalled();
    expect(Alert.alert).toHaveBeenCalledWith('Added 1 to your bag', 'Ajrakh Block-Print Kurta is already in your bag.');
  });

  it('counts each piece that could not go in, not each call', async () => {
    const belt = product('p5', 'Leather Belt', [variant('p5-one', null)]);
    const potli = product('p6', 'Potli Bag', [variant('p6-one', null)]);
    await open([
      answer(
        closet({
          itemCount: 4,
          entries: [entry(shorts, null), entry(belt, null), entry(potli, null), entry(kurta, null)],
        }),
      ),
      {
        // The closet adds its one-size pieces all together or not at all.
        request: { query: CLOSET_ADD_TO_CART, variables: { closetId: 'c1', productIds: ['p1', 'p5', 'p6'] } },
        result: { errors: [{ message: 'refused', extensions: { code: 'cannot_add_to_cart', extra: {} } }] },
      },
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select all' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add 4 to bag · ₹3,996' }));
    await fireEvent.press(sheet().getByRole('radio', { name: 'Select S' }));
    await fireEvent.press(sheet().getByRole('button', { name: 'Add 4 to bag · ₹3,996' }));

    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(addVariant).toHaveBeenCalledWith('p2-s');
    expect(Alert.alert).toHaveBeenCalledWith(
      'Added 1 to your bag',
      '3 could not be added: Could not add to your bag. Try again.',
    );
  });

  it('takes a piece out at once, and puts it back with the reason if Core refuses', async () => {
    const mocks = [
      answer(closet()),
      {
        request: { query: CLOSET_REMOVE_ITEM, variables: { closetId: 'c1', productId: 'p1' } },
        result: { errors: [{ message: 'refused', extensions: { code: 'closet_read_only', extra: {} } }] },
      },
    ];
    // Core's refusal waits until the piece has been seen gone.
    const answers = heldAnswers(mocks, ['ClosetRemoveItem']);
    await open(answers);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Denim Boyfriend Shorts from closet' }));
    expect(screen.queryByText('Denim Boyfriend Shorts')).toBeNull();
    await act(async () => answers.release());
    expect(await screen.findByText('Only editors can change this closet.')).toBeTruthy();
    expect(screen.getByText('Denim Boyfriend Shorts')).toBeTruthy();
  });

  it('removes a piece for good when Core agrees', async () => {
    await open([
      answer(closet()),
      {
        request: { query: CLOSET_REMOVE_ITEM, variables: { closetId: 'c1', productId: 'p1' } },
        result: { data: { closetRemoveItem: { __typename: 'Closet', id: 'c1', itemCount: 3 } } },
      },
      answer(closet({ itemCount: 3, entries: closet().entries.slice(1) })),
      closetsList,
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Denim Boyfriend Shorts from closet' }));
    await waitFor(() => expect(screen.getByText('3 items')).toBeTruthy());
    expect(screen.queryByText('Denim Boyfriend Shorts')).toBeNull();
  });

  it('lets a viewer look and add to their own bag, but not remove, invite or see the closet changed', async () => {
    await open([answer(closet({ members: [owner, priya, member('v', 'Neha', 'VIEWER')] }), 'v')]);
    expect(await screen.findByText('You can look, and add pieces to your own bag.')).toBeTruthy();
    expect(screen.queryByText('Invite')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Remove .* from closet$/ })).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' })).toBeTruthy();
  });

  it('leaves the closet after asking, and says when that deletes it', async () => {
    await open([
      answer(closet({ members: [owner] })),
      { request: { query: CLOSET_LEAVE, variables: { closetId: 'c1' } }, result: { data: { closetLeave: true } } },
      closetsList,
    ]);
    await openOptions();
    await fireEvent.press(options().getByRole('button', { name: 'Leave closet' }));
    expect(screen.queryByTestId('closet-options')).toBeNull();
    expect(Alert.alert).toHaveBeenLastCalledWith(
      'Leave and delete this closet?',
      'You are the last one in it, so it is deleted with its pieces.',
      expect.any(Array),
    );
    answerAlert('Leave closet');
    await waitFor(() => expect(handlers.onLeft).toHaveBeenCalled());
  });

  it('sends one leave for a second tap, and leaves the person where they went when Core answers after they went back', async () => {
    const sent = jest.fn(() => ({ data: { closetLeave: true } }));
    const answers = heldAnswers(
      [
        answer(closet()),
        // Room for a second request, were one sent.
        { request: { query: CLOSET_LEAVE, variables: { closetId: 'c1' } }, result: sent, maxUsageCount: 2 },
        closetsList,
      ],
      ['ClosetLeave'],
    );
    const { goElsewhere } = await open(answers);
    await openOptions();
    await fireEvent.press(options().getByRole('button', { name: 'Leave closet' }));
    await act(async () => {
      answerAlert('Leave closet');
      answerAlert('Leave closet');
    });
    await goElsewhere();
    expect(screen.getByText('Elsewhere')).toBeTruthy();
    await act(async () => answers.release());
    await waitFor(() => expect(sent).toHaveBeenCalled());
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(handlers.onLeft).not.toHaveBeenCalled();
  });

  it('goes back from the header', async () => {
    await open([answer(closet())]);
    await screen.findByText('Denim Boyfriend Shorts');
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('says so when the closet is gone, or empty', async () => {
    await open([answer(null)]);
    expect(
      await screen.findByText('This closet is not available. It may have been deleted, or you left it.'),
    ).toBeTruthy();
  });

  it('says what to do when the closet is empty', async () => {
    await open([answer(closet({ itemCount: 0, entries: [] }))]);
    expect(await screen.findByText('Nothing here yet')).toBeTruthy();
    expect(screen.getByText('Swipe down on a piece in Discover to save it here.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
  });
});

describe("A closet's More options", () => {
  const GONE = 'This closet is not available. It may have been deleted, or you left it.';
  const summary = (id: string, name: string) => ({
    __typename: 'Closet',
    id,
    name,
    itemCount: 4,
    members: [owner, priya, neha],
    items: [],
  });
  const myClosets = {
    me: { __typename: 'Me', id: 'me' },
    closets: [summary('c1', 'Diwali looks'), summary('c2', 'Office wear')],
  };
  const deleteAnswer = (result: MockedResponse['result']): MockedResponse => ({
    request: { query: CLOSET_DELETE, variables: { closetId: 'c1' } },
    result,
  });
  const refusal = (code: string) => ({ errors: [{ message: 'refused', extensions: { code, extra: {} } }] });

  /** The rows the sheet offers, of the three it can. */
  function rows(): string[] {
    return ['Rename closet', 'Delete closet', 'Leave closet'].filter(
      (name) => options().queryByRole('button', { name }) !== null,
    );
  }

  /** Opens the closet with My Closets already read, as when the person came from it. */
  async function openFromMyClosets(mocks: MockedResponse[]) {
    const cache = createCache();
    // As Core sends it, with the __typename the generated types leave out.
    cache.writeQuery({ query: CLOSETS, data: myClosets as unknown as ClosetsQuery });
    return open(mocks, EMPTY_BAG, cache);
  }

  async function startRename() {
    await openOptions();
    await fireEvent.press(options().getByRole('button', { name: 'Rename closet' }));
  }

  async function startDelete() {
    await openOptions();
    await fireEvent.press(options().getByRole('button', { name: 'Delete closet' }));
  }

  it("offers the owner Rename, Delete and Leave, under the closet's name, and closes from Cancel", async () => {
    await open([answer(closet())]);
    await openOptions();
    expect(options().getByRole('header', { name: 'Diwali looks' })).toBeTruthy();
    expect(rows()).toEqual(['Rename closet', 'Delete closet', 'Leave closet']);
    await fireEvent.press(options().getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('closet-options')).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
  });

  it('offers an editor Rename and Leave', async () => {
    await open([answer(closet(), 'u2')]);
    await openOptions();
    expect(rows()).toEqual(['Rename closet', 'Leave closet']);
  });

  it('offers a viewer Leave only', async () => {
    await open([answer(closet({ members: [owner, priya, member('v', 'Neha', 'VIEWER')] }), 'v')]);
    await openOptions();
    expect(rows()).toEqual(['Leave closet']);
  });

  it("renames the closet with the name trimmed, and shows Core's answer as its title", async () => {
    const listed = jest.fn(() => ({ data: myClosets }));
    await open([
      answer(closet()),
      // Not read yet: asked for once the sheet opens, for the names it may not repeat.
      { request: { query: CLOSETS }, result: listed },
      {
        request: { query: CLOSET_RENAME, variables: { closetId: 'c1', name: 'Festive looks' } },
        result: { data: { closetRename: { __typename: 'Closet', id: 'c1', name: 'Festive Looks' } } },
      },
    ]);
    await startRename();
    expect(screen.queryByTestId('closet-options')).toBeNull();
    expect(renameSheet().getByLabelText('Closet name').props.value).toBe('Diwali looks');
    expect(renameSheet().getByText('Everyone in this closet sees the new name.')).toBeTruthy();
    await waitFor(() => expect(listed).toHaveBeenCalled());
    await fireEvent.changeText(renameSheet().getByLabelText('Closet name'), '  Festive looks ');
    await fireEvent.press(renameSheet().getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('header', { name: 'Festive Looks' })).toBeTruthy();
    expect(screen.queryByTestId('rename-closet-sheet')).toBeNull();
    expect(screen.getByText('Closet renamed')).toBeTruthy();
  });

  it("refuses the name of another of the person's closets, with no request", async () => {
    const sent = jest.fn(() => ({ data: { closetRename: { __typename: 'Closet', id: 'c1', name: 'office wear' } } }));
    await openFromMyClosets([
      answer(closet()),
      { request: { query: CLOSET_RENAME, variables: { closetId: 'c1', name: 'office wear' } }, result: sent },
    ]);
    await startRename();
    await fireEvent.changeText(renameSheet().getByLabelText('Closet name'), 'office wear');
    await fireEvent.press(renameSheet().getByRole('button', { name: 'Save' }));
    expect(renameSheet().getByText('You already have a closet called Office wear.')).toBeTruthy();
    expect(sent).not.toHaveBeenCalled();
    // Its own name in new capitals is not another closet's: a new name, which may be saved.
    await fireEvent.changeText(renameSheet().getByLabelText('Closet name'), 'DIWALI LOOKS');
    expect(renameSheet().queryByText(/You already have a closet called/)).toBeNull();
    expect(renameSheet().getByRole('button', { name: 'Save' })).toBeEnabled();
  });

  it('deletes the closet after asking, and goes back before the closet leaves the cache', async () => {
    let cachedWhenLeaving: unknown;
    const { cache } = await open([answer(closet()), deleteAnswer({ data: { closetDelete: true } })]);
    handlers.onDeleted.mockImplementation(() => {
      cachedWhenLeaving = cache.extract()['Closet:c1'];
    });
    await startDelete();
    expect(screen.queryByTestId('closet-options')).toBeNull();
    expect(Alert.alert).toHaveBeenLastCalledWith(
      'Delete this closet?',
      'It is deleted for everyone in it, with its pieces. This cannot be undone.',
      [
        expect.objectContaining({ text: 'Cancel', style: 'cancel' }),
        expect.objectContaining({ text: 'Delete', style: 'destructive' }),
      ],
    );
    answerAlert('Delete');
    await waitFor(() => expect(handlers.onDeleted).toHaveBeenCalledTimes(1));
    expect(cachedWhenLeaving).toBeDefined();
    await waitFor(() => expect(cache.extract()['Closet:c1']).toBeUndefined());
    // While the screen slides away it shows the closet as it was, with nothing more to do: the body
    // is hidden from screen readers too.
    expect(screen.queryByText(GONE, { includeHiddenElements: true })).toBeNull();
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toBeTruthy();
    expect(screen.getByText('Denim Boyfriend Shorts', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.queryByText('Denim Boyfriend Shorts')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
  });

  it('never shows the closet as gone after deleting it, even when Core then says it is', async () => {
    const { cache } = await open([
      answer(closet({ members: [owner] })),
      deleteAnswer({ data: { closetDelete: true } }),
    ]);
    await startDelete();
    expect(Alert.alert).toHaveBeenLastCalledWith(
      'Delete this closet?',
      'Its pieces are removed with it. This cannot be undone.',
      expect.any(Array),
    );
    answerAlert('Delete');
    await waitFor(() => expect(handlers.onDeleted).toHaveBeenCalledTimes(1));
    // The closet's query, still mounted, hears from Core that the closet is not there.
    await act(async () => {
      cache.writeQuery({
        query: CLOSET,
        variables: { id: 'c1' },
        data: { me: { __typename: 'Me', id: 'me' }, closet: null } as ClosetQuery,
      });
    });
    expect(screen.queryByText(GONE, { includeHiddenElements: true })).toBeNull();
    expect(screen.getByText('Denim Boyfriend Shorts', { includeHiddenElements: true })).toBeTruthy();
  });

  it('says it is deleting while Core answers, sends one delete, and takes nothing but Back meanwhile', async () => {
    const sent = jest.fn(() => ({ data: { closetDelete: true } }));
    // Room for a second request, were one sent; Core answers only when the test says.
    const answers = heldAnswers([answer(closet()), { ...deleteAnswer(sent), maxUsageCount: 2 }], ['ClosetDelete']);
    await open(answers);
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' }));
    await startDelete();
    // Delete pressed twice, before the screen has drawn the first.
    await act(async () => {
      answerAlert('Delete');
      answerAlert('Delete');
    });
    expect(screen.getByText('Deleting the closet…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More options' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Add 1 to bag · ₹999' })).toBeDisabled();
    // The body takes no touch, and screen readers cannot reach it either.
    expect(screen.queryByRole('checkbox', { name: 'Select Ajrakh Block-Print Kurta' })).toBeNull();
    await fireEvent.press(
      screen.getByRole('checkbox', { name: 'Select Ajrakh Block-Print Kurta', includeHiddenElements: true }),
    );
    expect(screen.getByText('4 items · 1 selected', { includeHiddenElements: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);

    await act(async () => answers.release());
    await waitFor(() => expect(handlers.onDeleted).toHaveBeenCalledTimes(1));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Deleting the closet…')).toBeNull();
  });

  it('takes everything back when the delete fails, so it can be tried again', async () => {
    const answers = heldAnswers([answer(closet()), deleteAnswer(refusal('internal'))], ['ClosetDelete']);
    await open(answers);
    await startDelete();
    await act(async () => answerAlert('Delete'));
    expect(screen.getByText('Deleting the closet…')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('Could not delete the closet. Try again.')).toBeTruthy();
    expect(screen.queryByText('Deleting the closet…')).toBeNull();
    await fireEvent.press(screen.getByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' }));
    expect(screen.getByText('4 items · 1 selected')).toBeTruthy();
    await openOptions();
    expect(rows()).toEqual(['Rename closet', 'Delete closet', 'Leave closet']);
  });

  it('forgets the closet, and leaves the person where they went, when Core answers after they went back', async () => {
    const answers = heldAnswers([answer(closet()), deleteAnswer({ data: { closetDelete: true } })], ['ClosetDelete']);
    const { cache, goElsewhere } = await open(answers);
    await startDelete();
    await act(async () => answerAlert('Delete'));
    await goElsewhere();
    expect(screen.getByText('Elsewhere')).toBeTruthy();
    await act(async () => answers.release());
    await waitFor(() => expect(cache.extract()['Closet:c1']).toBeUndefined());
    expect(handlers.onDeleted).not.toHaveBeenCalled();
  });

  it('deletes nothing when the person cancels', async () => {
    const sent = jest.fn(() => ({ data: { closetDelete: true } }));
    await open([answer(closet()), deleteAnswer(sent)]);
    await startDelete();
    answerAlert('Cancel');
    expect(sent).not.toHaveBeenCalled();
    expect(handlers.onDeleted).not.toHaveBeenCalled();
  });

  it('says only the owner can delete it when Core refuses, and reads the closet again', async () => {
    const again = jest.fn(() => ({
      data: {
        me: { __typename: 'Me', id: 'me' },
        closet: closet({ members: [member('me', 'Riya', 'EDITOR'), priya] }),
      },
    }));
    await open([
      answer(closet()),
      deleteAnswer(refusal('not_owner')),
      { request: { query: CLOSET, variables: { id: 'c1' } }, result: again },
    ]);
    await startDelete();
    answerAlert('Delete');
    expect(await screen.findByText("Only the closet's owner can delete it.")).toBeTruthy();
    await waitFor(() => expect(again).toHaveBeenCalled());
    expect(handlers.onDeleted).not.toHaveBeenCalled();
    // Now an editor: Delete is no longer offered.
    await openOptions();
    expect(rows()).toEqual(['Rename closet', 'Leave closet']);
  });

  it('says so when the phone is offline, and stays', async () => {
    await open([
      answer(closet()),
      { request: { query: CLOSET_DELETE, variables: { closetId: 'c1' } }, error: new Error('Network request failed') },
    ]);
    await startDelete();
    answerAlert('Delete');
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    expect(handlers.onDeleted).not.toHaveBeenCalled();
  });

  it('says it could not delete the closet for any other refusal, and stays', async () => {
    await open([answer(closet()), deleteAnswer(refusal('internal'))]);
    await startDelete();
    answerAlert('Delete');
    expect(await screen.findByText('Could not delete the closet. Try again.')).toBeTruthy();
    expect(handlers.onDeleted).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'More options' })).toBeTruthy();
  });
});

describe('A closet piece', () => {
  const openPiece = (mocks: MockedResponse[], bagVariantIds: ReadonlySet<string> = EMPTY_BAG, productId = 'p2') =>
    render(
      <MockedProvider mocks={mocks} cache={createCache()}>
        <ClosetPieceScreen
          closetId="c1"
          productId={productId}
          onBack={handlers.onBack}
          addVariant={addVariant}
          onAddedToBag={handlers.onAddedToBag}
          bagVariantIds={bagVariantIds}
          renderDetails={(id) => <Text>Sections of {id}</Text>}
        />
      </MockedProvider>,
    );

  it('shows the closet name over the card and its rating, without the swipe hint', async () => {
    await openPiece([answer(closet())]);
    expect(await screen.findByRole('header', { name: 'Diwali looks' })).toBeTruthy();
    expect(screen.getByLabelText('Rated 4.6 from 4000 reviews')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    expect(screen.queryByText(/swipe up/)).toBeNull();
  });

  it('asks a size, then adds the one picked and goes to the bag', async () => {
    await openPiece([answer(closet())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to bag' }));
    expect(await screen.findByText('Pick a size first.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add to bag' }));
    await waitFor(() => expect(handlers.onAddedToBag).toHaveBeenCalledTimes(1));
    expect(addVariant).toHaveBeenCalledWith('p2-s');
  });

  it('refuses a size that is in the bag already', async () => {
    await openPiece([answer(closet())], new Set(['p2-s']));
    await fireEvent.press(await screen.findByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add to bag' }));
    expect(await screen.findByText('Size S of Ajrakh Block-Print Kurta is already in your bag.')).toBeTruthy();
    expect(addVariant).not.toHaveBeenCalled();
    expect(handlers.onAddedToBag).not.toHaveBeenCalled();
  });

  it('refuses a one-size piece that is in the bag already', async () => {
    await openPiece([answer(closet())], new Set(['p1-one']), 'p1');
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to bag' }));
    expect(await screen.findByText('Denim Boyfriend Shorts is already in your bag.')).toBeTruthy();
    expect(addVariant).not.toHaveBeenCalled();
  });

  it("opens the label's own site for a piece sold there", async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await openPiece([answer(closet())], EMPTY_BAG, 'p4');
    await fireEvent.press(await screen.findByRole('button', { name: "Buy on the label's site" }));
    expect(openURL).toHaveBeenCalledWith('https://label.example/anarkali');
    expect(addVariant).not.toHaveBeenCalled();
  });

  it('neither offers nor opens a link that is not a web page', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    const badLink = entry({ ...scraped, externalUrl: 'tel:+919876543210' }, null);
    await openPiece([answer(closet({ entries: [badLink] }))], EMPTY_BAG, 'p4');
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to bag' }));
    expect(await screen.findByText('This piece is sold out.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: "Buy on the label's site" })).toBeNull();
    expect(openURL).not.toHaveBeenCalled();
    expect(addVariant).not.toHaveBeenCalled();
  });

  it('stays and says why when the size could not be added', async () => {
    addVariant.mockResolvedValueOnce({ ok: false, message: 'That size just sold out.' });
    await openPiece([answer(closet())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Select M' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add to bag' }));
    expect(await screen.findByText('That size just sold out.')).toBeTruthy();
    expect(handlers.onAddedToBag).not.toHaveBeenCalled();
  });

  it('turns to its size guide and to its details, and back', async () => {
    await openPiece([answer(closet())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Size guide' }));
    expect(screen.getByRole('header', { name: 'Size guide' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Flip card for details' }));
    expect(screen.getByText('Sections of p2')).toBeTruthy();
  });

  it('takes the piece out of the closet and goes back', async () => {
    await openPiece([
      answer(closet()),
      {
        request: { query: CLOSET_REMOVE_ITEM, variables: { closetId: 'c1', productId: 'p2' } },
        result: { data: { closetRemoveItem: { __typename: 'Closet', id: 'c1', itemCount: 3 } } },
      },
      answer(closet()),
      closetsList,
    ]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(handlers.onBack).toHaveBeenCalled());
  });

  it('offers no Remove to a viewer', async () => {
    await openPiece([answer(closet({ members: [owner, member('v', 'Neha', 'VIEWER')] }), 'v')]);
    expect(await screen.findByRole('button', { name: 'Add to bag' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});

/**
 * Renders `ui` in light, then in dark, each brought to the same state by `ready`, and returns both
 * trees. The dark render stays up for its own checks. Two passes rather than findUnchangedColours,
 * which takes its trees before the closet's answer comes.
 */
async function lightThenDark(ui: () => ReactElement, ready: () => Promise<unknown>) {
  const light = await renderInScheme(ui(), 'light');
  await ready();
  const lightTree = light.toJSON() as HostTree;
  await light.unmount();
  const dark = await renderInScheme(ui(), 'dark');
  await ready();
  return { lightTree, darkTree: dark.toJSON() as HostTree };
}

/** The outermost host node: the screen's root (toJSON gives the screen and its closed sheets). */
const rootOf = (tree: HostTree) => (Array.isArray(tree) ? tree[0] : tree) as HostNode;

const ALL = { includeHiddenElements: true };

describe('Closet detail in dark (S-24)', () => {
  const refused: MockedResponse = {
    request: { query: CLOSET_REMOVE_ITEM, variables: { closetId: 'c1', productId: 'p2' } },
    result: { errors: [{ message: 'refused', extensions: { code: 'closet_read_only', extra: {} } }] },
  };
  const ui = () => (
    <MockedProvider mocks={[answer(closet()), refused]} cache={createCache()}>
      <ClosetDetailScreen closetId="c1" {...handlers} addVariant={addVariant} bagVariantIds={EMPTY_BAG} />
    </MockedProvider>
  );
  /** The shorts ticked, and a remove Core refused: the footer, the ring and the toast show. */
  const ready = async () => {
    await fireEvent.press(await screen.findByRole('checkbox', { name: 'Select Denim Boyfriend Shorts' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Remove Ajrakh Block-Print Kurta from closet' }));
    await screen.findByText('Only editors can change this closet.');
    await screen.findByText('Ajrakh Block-Print Kurta');
  };
  const addButton = () => screen.getByRole('button', { name: 'Add 1 to bag · ₹999' });

  it('keeps the footer white in light', async () => {
    await renderInScheme(ui(), 'light');
    await ready();
    expect(addButton().parent).toHaveStyle({ backgroundColor: lightColors.background });
    expect(screen.getByText('Only editors can change this closet.')).toHaveStyle({ color: lightColors.toastText });
  });

  it('draws the page and the footer on ink, the members row #241D19, and amber ticks, ring and button', async () => {
    const { lightTree, darkTree } = await lightThenDark(ui, ready);
    expect(styleOf(rootOf(darkTree)).backgroundColor).toBe('#0E0B09');
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByRole('button', { name: 'You, Priya and Neha. Share this closet' })).toHaveStyle({
      backgroundColor: '#241D19',
    });
    const face = screen.getAllByText('P', ALL)[0];
    expect(face).toHaveStyle({ color: '#17120E' });
    expect(face?.parent).toHaveStyle({ backgroundColor: '#FAB62A', borderColor: '#241D19' });
    expect(screen.getByText('You, Priya and Neha')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Invite')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('4 items · 1 selected')).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('Select all')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getAllByText('Kalki Studio')[0]).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Added by Priya')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Denim Boyfriend Shorts')).toHaveStyle({ color: '#FFFCE3' });

    const control = 'rgba(23, 18, 14, 0.88)';
    expect(screen.getByRole('button', { name: 'Remove Denim Boyfriend Shorts from closet' })).toHaveStyle({
      backgroundColor: control,
    });
    const on = screen.getByRole('checkbox', { name: 'Denim Boyfriend Shorts, selected' });
    expect(on.children[0]).toHaveStyle({ backgroundColor: control });
    expect((on.children[0] as typeof on).children[0]).toHaveStyle({
      backgroundColor: '#FAB62A',
      borderColor: '#FAB62A',
    });
    const off = screen.getByRole('checkbox', { name: 'Select Ajrakh Block-Print Kurta' });
    expect((off.children[0] as typeof off).children[0]).toHaveStyle({
      backgroundColor: '#1A1512',
      borderColor: '#4A3F37',
    });
    expect(screen.getByTestId('chosen-p1', ALL)).toHaveStyle({ borderColor: '#FAB62A' });

    expect(addButton().parent).toHaveStyle({ backgroundColor: '#0E0B09' });
    expect(addButton()).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(addButton()).getByText('Add 1 to bag · ₹999')).toHaveStyle({ color: '#17120E' });
    const toast = screen.getByText('Only editors can change this closet.');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(toast.parent).toHaveStyle({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });

    expect(findLightOnlyColours(darkTree)).toEqual([]);
    expect(diffColours(lightTree, darkTree)).toEqual([]);
  });
});

/** Every colour drawn inside the piece's card, in order. */
function cardColours(tree: HostTree): string[] {
  const found: string[] = [];
  const walk = (node: HostNode, inside: boolean) => {
    const here = inside || node.props.testID === 'closet-piece-card';
    if (here) {
      Object.entries(styleOf(node)).forEach(([key, value]) => {
        if (/color$/i.test(key) && key !== 'shadowColor') found.push(`${node.type} ${key} ${String(value)}`);
      });
      if (node.props.color !== undefined) found.push(`${node.type} color ${String(node.props.color)}`);
    }
    (node.children ?? []).forEach((child) => {
      if (typeof child !== 'string') walk(child, here);
    });
  };
  (Array.isArray(tree) ? tree : tree ? [tree] : []).forEach((node) => walk(node, false));
  return found;
}

describe('A closet piece in dark (S-25)', () => {
  const ui = () => (
    <MockedProvider mocks={[answer(closet())]} cache={createCache()}>
      <ClosetPieceScreen
        closetId="c1"
        productId="p2"
        onBack={handlers.onBack}
        addVariant={addVariant}
        onAddedToBag={handlers.onAddedToBag}
        bagVariantIds={EMPTY_BAG}
        renderDetails={(id) => <Text>Sections of {id}</Text>}
      />
    </MockedProvider>
  );
  /** The card, and a notice from Add to bag with no size picked. */
  const ready = async () => {
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to bag' }));
    await screen.findByText('Pick a size first.');
  };

  it('draws the page on ink with paper and amber buttons, and keeps the card front', async () => {
    const { lightTree, darkTree } = await lightThenDark(ui, ready);
    expect(styleOf(rootOf(darkTree)).backgroundColor).toBe('#0E0B09');
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toHaveStyle({ color: '#FFFCE3' });
    const remove = screen.getByRole('button', { name: 'Remove' });
    expect(remove).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(within(remove).getByText('Remove')).toHaveStyle({ color: '#FFFCE3' });
    const add = screen.getByRole('button', { name: 'Add to bag' });
    expect(add).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(add).getByText('Add to bag')).toHaveStyle({ color: '#17120E' });
    const toast = screen.getByText('Pick a size first.');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(toast.parent).toHaveStyle({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });

    // The card front is the design's in both themes: only the grey under its photo turns (decision D1).
    const lightCard = cardColours(lightTree);
    expect(lightCard.length).toBeGreaterThan(0);
    expect(cardColours(darkTree)).toEqual(
      lightCard.map((entry) => entry.replace(lightColors.cardPlaceholder, darkColors.cardPlaceholder)),
    );

    expect(findLightOnlyColours(darkTree)).toEqual([]);
    expect(diffColours(lightTree, darkTree, { allow: { testIDs: ['closet-piece-card'] } })).toEqual([]);
  });
});
