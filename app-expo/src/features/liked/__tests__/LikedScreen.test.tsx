import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { graphql } from '../../../infrastructure/graphql/gql';
import { initI18n } from '../../../lib/i18n';
import { LIKED_PAGE, LIKED_PRODUCTS } from '../api/liked';
import { LikedScreen } from '../screens/LikedScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import { diffColours, findLightOnlyColours, renderInScheme, styleOf, type HostTree } from '../../../test/theme';
import type { ColorScheme } from '../../../ui';

beforeAll(() => {
  initI18n();
});

// The same document the screen sends; its text must match for the mock to answer.
const LIKE_REMOVE = graphql(`
  mutation LikeRemove($productId: UUID!) {
    likeRemove(productId: $productId)
  }
`);

function product(id: string, overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Product',
    id,
    title: `Kurta ${id}`,
    brandName: 'Label',
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Store' },
    images: [{ __typename: 'ProductImage', url: `https://img.example/${id}.jpg`, position: 0 }],
    variants: [
      { __typename: 'Variant', id: `${id}-s`, size: 'S', pricePaise: 99_900, mrpPaise: 149_900, inStock: false },
      { __typename: 'Variant', id: `${id}-m`, size: 'M', pricePaise: 99_900, mrpPaise: 149_900, inStock: true },
    ],
    minPricePaise: 99_900,
    buyable: true,
    externalUrl: null,
    ...overrides,
  };
}

const like = (id: string) => ({ __typename: 'LikedProduct', cursor: `c-${id}`, product: product(id) });

function page(ids: string[], cursor?: string): MockedResponse {
  return {
    request: { query: LIKED_PRODUCTS, variables: cursor ? { cursor, limit: LIKED_PAGE } : { limit: LIKED_PAGE } },
    result: { data: { likedProducts: ids.map(like) } },
  };
}

/** A next page asked for and never answered: requests have no timeout. */
const unanswered = (cursor: string): MockedResponse => ({ request: page([], cursor).request, delay: Infinity });

const removal = (id: string, ok = true): MockedResponse => ({
  request: { query: LIKE_REMOVE, variables: { productId: id } },
  ...(ok ? { result: { data: { likeRemove: true } } } : { error: new Error('offline') }),
});

const onStartSwiping = jest.fn();
const onOpen = jest.fn();
const onAddToCloset = jest.fn((_product: { id: string }) => Promise.resolve<string | null>(null));
const onAddToBag = jest.fn((_product: { id: string }) => Promise.resolve<string | null>(null));
const onRetrySession = jest.fn();
interface Shown {
  visit?: number;
  saving?: number;
  notKept?: number;
}
const cache = { current: createCache() };
beforeEach(() => {
  jest.clearAllMocks();
  cache.current = createCache();
});
/** The screen inside one provider; render it again with other numbers to update it in place. */
const screenWith = (mocks: MockedResponse[] | HeldAnswers, { visit = 1, saving = 0, notKept = 0 }: Shown = {}) => (
  <MockedProvider {...answersFrom(mocks)} cache={cache.current}>
    <LikedScreen
      visit={visit}
      saving={saving}
      notKept={notKept}
      onStartSwiping={onStartSwiping}
      onOpen={onOpen}
      onAddToCloset={onAddToCloset}
      onAddToBag={onAddToBag}
      onRetrySession={onRetrySession}
    />
  </MockedProvider>
);
const open = (mocks: MockedResponse[] | HeldAnswers, shown?: Shown) => render(screenWith(mocks, shown));

/** FlashList marks itself loaded a frame after its first layout: let that frame pass inside act. */
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const many = (from: number, count: number) => Array.from({ length: count }, (_, i) => `p${from + i}`);

describe('Liked Stuff', () => {
  it("shows Core's liked pieces with brand, title, price and how many", async () => {
    const answers = heldAnswers([page(['a', 'b', 'c'])]);
    await open(answers);
    expect(screen.getByTestId('liked-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('Kurta a')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Liked Stuff' })).toBeTruthy();
    expect(screen.getByText('3 items')).toBeTruthy();
    expect(screen.getAllByText('Label')).toHaveLength(3);
    expect(screen.getByText('Kurta c')).toBeTruthy();
    expect(screen.getAllByText('₹999')).toHaveLength(3);
    // The tile shows the price alone: sizes, MRP and % off are on the card.
    expect(screen.queryByText('33% off')).toBeNull();
    expect(screen.queryByText('₹1,499')).toBeNull();
    expect(screen.queryByLabelText('S, sold out')).toBeNull();
  });

  it('shows the brand, or the store when Core has no brand', async () => {
    const unbranded = { __typename: 'LikedProduct', cursor: 'c-a', product: product('a', { brandName: null }) };
    await open([{ request: page([]).request, result: { data: { likedProducts: [unbranded] } } }]);
    expect(await screen.findByText('Store')).toBeTruthy();
  });

  it('staggers the photos by their place in the grid', async () => {
    await open([page(['a', 'b', 'c', 'd'])]);
    await screen.findByText('Kurta d');
    await settle();
    const heights = ['a', 'b', 'c', 'd'].map(
      (id) => StyleSheet.flatten(screen.getByRole('button', { name: `Open Kurta ${id} card` }).props.style).height,
    );
    // 1.133, 1.445 and 1.329 of the column's width, then again from the first.
    const column = (Dimensions.get('window').width - 16 * 2 - 12) / 2;
    expect(heights).toEqual([1.133, 1.445, 1.329, 1.133].map((ratio) => Math.round(column * ratio)));
  });

  it("opens a piece's card from its photo", async () => {
    await open([page(['a'])]);
    const photo = await screen.findByRole('button', { name: 'Open Kurta a card' });
    await settle();
    await fireEvent.press(photo);
    expect(onOpen).toHaveBeenCalledWith('a');
    expect(onAddToBag).not.toHaveBeenCalled();
  });

  it('asks the route to add a piece to the bag from its tile, and says what it answers', async () => {
    let answer: (message: string | null) => void = () => undefined;
    onAddToBag.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await open([page(['a'])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add Kurta a to bag' }));
    expect(onAddToBag).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(onOpen).not.toHaveBeenCalled();
    // While the bag answers, the button is busy and a second tap does nothing.
    const busy = screen.getByRole('button', { name: 'Add Kurta a to bag', busy: true });
    await fireEvent.press(busy);
    expect(onAddToBag).toHaveBeenCalledTimes(1);
    await act(async () => answer('That size just sold out.'));
    expect(screen.getByText('That size just sold out.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Add Kurta a to bag', busy: false })).toBeTruthy();
  });

  it("offers the label's own site on the tile of a piece sold there", async () => {
    const external = {
      __typename: 'LikedProduct',
      cursor: 'c-a',
      product: product('a', { buyable: false, externalUrl: 'https://label.example/a' }),
    };
    await open([{ request: page([]).request, result: { data: { likedProducts: [external] } } }]);
    await fireEvent.press(await screen.findByRole('button', { name: "Buy Kurta a on the label's site" }));
    expect(onAddToBag).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it("does not offer the label's site on a tile whose link is not a web page", async () => {
    const external = {
      __typename: 'LikedProduct',
      cursor: 'c-a',
      product: product('a', { buyable: false, externalUrl: 'tel:+919876543210' }),
    };
    await open([{ request: page([]).request, result: { data: { likedProducts: [external] } } }]);
    expect(await screen.findByRole('button', { name: 'Add Kurta a to bag' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: "Buy Kurta a on the label's site" })).toBeNull();
  });

  it('asks the route to add a piece to a closet from its tile, and says where it went', async () => {
    onAddToCloset.mockResolvedValueOnce('Saved to Diwali looks');
    await open([page(['a'])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add Kurta a to a closet' }));
    expect(onAddToCloset).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(await screen.findByText('Saved to Diwali looks')).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('says "1 item" for one', async () => {
    await open([page(['a'])]);
    expect(await screen.findByText('1 item')).toBeTruthy();
  });

  it('invites to start swiping when nothing is liked', async () => {
    await open([page([])]);
    expect(await screen.findByText('Nothing liked yet!')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Liked Stuff' })).toBeTruthy();
    expect(screen.getByText('Swipe right on anything you love and it will wait for you here.')).toBeTruthy();
    // No count on the empty page.
    expect(screen.queryByText(/items?$/)).toBeNull();
    expect(screen.queryByTestId('liked-list')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));
    expect(onStartSwiping).toHaveBeenCalled();
  });

  it('takes a piece off the list once Core has removed it', async () => {
    await open([page(['a', 'b']), removal('a')]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Kurta a from liked' }));
    await waitFor(() => expect(screen.queryByText('Kurta a')).toBeNull());
    expect(screen.getByText('Kurta b')).toBeTruthy();
    expect(screen.getByText('1 item')).toBeTruthy();
  });

  it('keeps the piece and says so when the removal fails', async () => {
    await open([page(['a']), removal('a', false)]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Kurta a from liked' }));
    expect(await screen.findByText('Could not remove it. Try again.')).toBeTruthy();
    expect(screen.getByText('Kurta a')).toBeTruthy();
  });

  it('shows "50+" while Core may have more, and appends the next page at the end of the list', async () => {
    const first = many(0, LIKED_PAGE);
    // Core's next page may repeat a like already shown; it is listed once.
    await open([page(first), page([first.at(-1)!, 'last'], `c-${first.at(-1)}`)]);
    expect(await screen.findByText(`${LIKED_PAGE}+ items`)).toBeTruthy();
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE + 1} items`)).toBeTruthy();
  });

  it('still loads older likes after one is taken off a full first page', async () => {
    const first = many(0, LIKED_PAGE);
    await open([page(first), removal('p0'), page(['older'], `c-${first.at(-1)}`)]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Kurta p0 from liked' }));
    // Core answered a full page, so there may be more, however short the list is now.
    expect(await screen.findByText(`${LIKED_PAGE - 1}+ items`)).toBeTruthy();
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE} items`)).toBeTruthy();
  });

  it('can load the older likes again after a refresh takes a fully loaded list back to its first page', async () => {
    const first = many(0, LIKED_PAGE);
    const older = page(['older'], `c-${first.at(-1)}`);
    const answers = heldAnswers([page(first), older, page(first), page([], 'c-older'), older], []);
    const view = await open(answers);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    await screen.findByText(`${LIKED_PAGE + 1} items`);

    answers.hold('LikedProducts');
    await view.rerender(screenWith(answers, { visit: 2 }));
    // Until Core answers, the list on screen is still the whole list.
    expect(screen.getByText(`${LIKED_PAGE + 1} items`)).toBeTruthy();
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    await act(async () => answers.release());
    expect(await screen.findByText(`${LIKED_PAGE}+ items`)).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE + 1} items`)).toBeTruthy();
  });

  it('leaves no gap when a refresh starts while the next page is on its way', async () => {
    const first = many(0, LIKED_PAGE);
    const [last, beforeLast] = [first.at(-1)!, first.at(-2)!];
    // A new like pushes the first page's last piece onto the second page.
    const refreshed = ['new', ...first.slice(0, -1)];
    const answers = heldAnswers(
      [
        page(first),
        { ...page(['older'], `c-${last}`), delay: 60 },
        { ...page(refreshed), delay: 0 },
        page([last, 'older'], `c-${beforeLast}`),
      ],
      [],
    );
    const view = await open(answers);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    answers.hold('LikedProducts');
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    await view.rerender(screenWith(answers, { visit: 2 }));
    await act(async () => answers.release());
    expect(await screen.findByText('Kurta new')).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.getByText(`${LIKED_PAGE}+ items`)).toBeTruthy();
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE + 2} items`)).toBeTruthy();
  });

  it('loads the next page once the refresh has answered, when the end was reached before it did', async () => {
    const first = many(0, LIKED_PAGE);
    const refreshed = ['new', ...first.slice(0, -1)];
    const [last, beforeLast] = [first.at(-1)!, first.at(-2)!];
    const answers = heldAnswers([page(first), page(refreshed), page([last, 'older'], `c-${beforeLast}`)], []);
    const view = await open(answers);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    answers.hold('LikedProducts');
    await view.rerender(screenWith(answers, { visit: 2 }));
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    await act(async () => answers.release());
    expect(await screen.findByText(`${LIKED_PAGE + 2} items`)).toBeTruthy();
  });

  it('shows a new like on each visit while a next page never answers, and can still load older likes', async () => {
    const first = many(0, LIKED_PAGE);
    const second = ['new', ...first.slice(0, -1)];
    const third = ['newer', ...second.slice(0, -1)];
    const mocks = [
      page(first),
      unanswered(`c-${first.at(-1)}`),
      page(second),
      page(third),
      page([...first.slice(-2), 'older'], `c-${third.at(-1)}`),
    ];
    const view = await open(mocks);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');

    await view.rerender(screenWith(mocks, { visit: 2 }));
    expect(await screen.findByText('Kurta new')).toBeTruthy();
    await view.rerender(screenWith(mocks, { visit: 3 }));
    expect(await screen.findByText('Kurta newer')).toBeTruthy();
    expect(screen.getByText(`${LIKED_PAGE}+ items`)).toBeTruthy();
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE + 3} items`)).toBeTruthy();
  });

  it('asks again for the very page that never answered, once a refresh finds the list unchanged', async () => {
    const first = many(0, LIKED_PAGE);
    const cursor = `c-${first.at(-1)}`;
    const mocks = [page(first), unanswered(cursor), page(first), page(['older'], cursor)];
    const view = await open(mocks);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    await view.rerender(screenWith(mocks, { visit: 2 }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE + 1} items`)).toBeTruthy();
  });

  it.each([
    ['answers before the refresh', { delay: 0 }, 60],
    ['fails before the refresh', { delay: 0, error: new Error('offline') }, 60],
    ['fails after the refresh', { delay: 60, error: new Error('offline') }, 0],
  ])('shows the refreshed list and what follows it when the next page %s', async (_when, outcome, refreshDelay) => {
    const first = many(0, LIKED_PAGE);
    const [last, beforeLast] = [first.at(-1)!, first.at(-2)!];
    const older = page(['older'], `c-${last}`);
    const answers = heldAnswers(
      [
        page(first),
        'error' in outcome ? { request: older.request, ...outcome } : { ...older, ...outcome },
        { ...page(['new', ...first.slice(0, -1)]), delay: refreshDelay },
        page([last, 'older'], `c-${beforeLast}`),
      ],
      [],
    );
    const view = await open(answers);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    answers.hold('LikedProducts');
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    await view.rerender(screenWith(answers, { visit: 2 }));
    await act(async () => answers.release());
    expect(await screen.findByText('Kurta new')).toBeTruthy();
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.getByText(`${LIKED_PAGE}+ items`)).toBeTruthy();
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE + 2} items`)).toBeTruthy();
  });

  it('keeps the page asked for after a refresh when the one from before it answers first', async () => {
    const first = many(0, LIKED_PAGE);
    const [last, beforeLast] = [first.at(-1)!, first.at(-2)!];
    const mocks = [
      page(first),
      { ...page(['older'], `c-${last}`), delay: 150 },
      { ...page(['new', ...first.slice(0, -1)]), delay: 0 },
      { ...page([last, 'older'], `c-${beforeLast}`), delay: 300 },
    ];
    const view = await open(mocks);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    await view.rerender(screenWith(mocks, { visit: 2 }));
    await screen.findByText('Kurta new');
    await fireEvent(screen.getByTestId('liked-list'), 'endReached');
    expect(await screen.findByText(`${LIKED_PAGE + 2} items`)).toBeTruthy();
  });

  it('asks once for a next page that fails, and again when the end is scrolled back to', async () => {
    const first = many(0, LIKED_PAGE);
    const asked = jest.fn(() => 0);
    const { request } = page([], `c-${first.at(-1)}`);
    await open([page(first), { request, error: new Error('offline'), delay: asked, maxUsageCount: 5 }]);
    await screen.findByText(`${LIKED_PAGE}+ items`);
    await settle();
    // Real scrolls, as FlashList says the end is reached again each time it is given a new list.
    const scrollTo = async (y: number) => {
      const nativeEvent = { contentOffset: { x: 0, y }, contentSize: { width: 0, height: 0 }, layoutMeasurement: {} };
      await fireEvent.scroll(screen.getByTestId('liked-list'), { nativeEvent });
      await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    };
    await scrollTo(99_999);
    expect(asked).toHaveBeenCalledTimes(1);
    await scrollTo(0);
    await scrollTo(99_999);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it('still knows there may be more after a refresh that failed', async () => {
    const mocks: MockedResponse[] = [
      page(many(0, LIKED_PAGE)),
      removal('p0'),
      { request: page([]).request, error: new Error('offline') },
    ];
    const view = await open(mocks);
    await fireEvent.press(await screen.findByRole('button', { name: 'Remove Kurta p0 from liked' }));
    await screen.findByText(`${LIKED_PAGE - 1}+ items`);
    await view.rerender(screenWith(mocks, { visit: 2 }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(screen.getByText(`${LIKED_PAGE - 1}+ items`)).toBeTruthy();
  });

  it('offers to try again when the list cannot load, and says when the phone is offline', async () => {
    await open([{ request: page([]).request, error: new Error('down') }, page(['a'])]);
    expect(await screen.findByText(/Could not load your liked pieces|You are offline/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Kurta a')).toBeTruthy();
    expect(onRetrySession).toHaveBeenCalledTimes(1);
  });

  it("shows only Core's newest answer when the screen opens again over a cached list", async () => {
    // Each provider has its own mock link, so each mount is given its own answer.
    const first = await render(screenWith([page(['a'])]));
    expect(await screen.findByText('Kurta a')).toBeTruthy();
    await first.unmount();
    await render(screenWith([page(['b'])]));
    expect(await screen.findByText('Kurta b')).toBeTruthy();
    expect(screen.queryByText('Kurta a')).toBeNull();
  });

  it('asks Core again when the tab comes back into view, and shows its answer alone', async () => {
    const mocks = [page(['a']), page(['b'])];
    const view = await open(mocks);
    expect(await screen.findByText('1 item')).toBeTruthy();
    await view.rerender(screenWith(mocks, { visit: 2 }));
    expect(await screen.findByText('Kurta b')).toBeTruthy();
    expect(screen.queryByText('Kurta a')).toBeNull();
  });

  it('shows likes still on their way as "Saving…", not as "Nothing liked yet!"', async () => {
    await open([page([])], { saving: 2 });
    await waitFor(() => expect(screen.queryByTestId('liked-loading')).toBeNull());
    expect(screen.getByText('Saving 2 likes… They show here once they are sent.')).toBeTruthy();
    expect(screen.queryByText('Nothing liked yet!')).toBeNull();
  });

  it('asks Core again once likes have been sent, and shows them', async () => {
    const mocks = [page([]), page(['a'])];
    const view = await open(mocks, { saving: 1 });
    expect(await screen.findByText('Saving 1 like… It shows here once it is sent.')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('liked-loading')).toBeNull());
    expect(screen.queryByText(/items?$/)).toBeNull();
    await view.rerender(screenWith(mocks, { saving: 0 }));
    expect(await screen.findByText('Kurta a')).toBeTruthy();
    await settle();
    expect(screen.queryByText(/Saving/)).toBeNull();
  });

  it('does not say nothing is liked while it fetches the likes just sent', async () => {
    const mocks = [page([]), { ...page(['a']), delay: 50 }];
    const view = await open(mocks, { saving: 1 });
    await waitFor(() => expect(screen.queryByTestId('liked-loading')).toBeNull());
    await view.rerender(screenWith(mocks, { saving: 0 }));
    expect(screen.queryByText('Nothing liked yet!')).toBeNull();
    expect(await screen.findByText('Kurta a')).toBeTruthy();
  });

  it('says once, quietly, when Core did not keep a like', async () => {
    const mocks = [page(['a'])];
    const view = await open(mocks, { saving: 2 });
    await screen.findByText('Kurta a');
    expect(screen.queryByText(/no longer available/)).toBeNull();
    await view.rerender(screenWith(mocks, { saving: 2, notKept: 1 }));
    expect(screen.getByText('One item is no longer available.')).toBeTruthy();
    await view.rerender(screenWith(mocks, { saving: 2, notKept: 3 }));
    expect(screen.getByText('2 items are no longer available.')).toBeTruthy();
  });
});

/** A host element as the queries return it. */
type Element = ReturnType<typeof screen.getByText>;

/** The nearest element at or above `node` that paints a background. */
function painted(node: Element): Element {
  let current: Element | null = node;
  while (current && styleOf(current).backgroundColor === undefined) current = current.parent;
  if (!current) throw new Error('Nothing above paints a background');
  return current;
}

/** Every colour drawn inside `node` (its icons' glyphs, a spinner's colour), in tree order. */
function coloursInside(node: Element): unknown[] {
  const found: unknown[] = [];
  const walk = (current: Element) => {
    const { color } = styleOf(current);
    if (color !== undefined) found.push(color);
    if (typeof current.props.color === 'string') found.push(current.props.color);
    current.children.forEach((child) => {
      if (typeof child !== 'string') walk(child);
    });
  };
  node.children.forEach((child) => {
    if (typeof child !== 'string') walk(child);
  });
  return found;
}

const openIn = (scheme: ColorScheme, mocks: MockedResponse[] | HeldAnswers, shown?: Shown) =>
  renderInScheme(screenWith(mocks, shown), scheme);

/** Liked Stuff with two pieces, a like still saving and a toast, drawn in `scheme`; then unmounted. */
async function listTree(scheme: ColorScheme): Promise<HostTree> {
  cache.current = createCache();
  onAddToCloset.mockResolvedValueOnce('Saved to Diwali looks');
  const view = await openIn(scheme, [page(['a', 'b'])], { saving: 1 });
  await fireEvent.press(await screen.findByRole('button', { name: 'Add Kurta a to a closet' }));
  await screen.findByText('Saved to Diwali looks');
  await settle();
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

/** The empty page (S-21) drawn in `scheme`; then unmounted. */
async function emptyTree(scheme: ColorScheme): Promise<HostTree> {
  cache.current = createCache();
  const view = await openIn(scheme, [page([])]);
  await screen.findByText('Nothing liked yet!');
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

describe('Liked Stuff in dark (S-20)', () => {
  it('draws the page, the tiles, the text, the circles and the toast in the dark colours', async () => {
    onAddToCloset.mockResolvedValueOnce('Saved to Diwali looks');
    await openIn('dark', [page(['a', 'b', 'c'])]);
    expect(await screen.findByText('Kurta a')).toBeTruthy();
    await settle();

    expect(styleOf(painted(screen.getByRole('header', { name: 'Liked Stuff' })))).toMatchObject({
      backgroundColor: '#0E0B09',
    });
    expect(screen.getByRole('header', { name: 'Liked Stuff' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('3 items')).toHaveStyle({ color: '#B5AA9C' });
    // The tile: the card, its brand and price in Paper, the name in the tertiary warm grey.
    expect(styleOf(painted(screen.getByText('Kurta a')))).toMatchObject({ backgroundColor: '#1A1512' });
    expect(screen.getAllByText('Label')[0]).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getAllByText('₹999')[0]).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Kurta a')).toHaveStyle({ color: '#B5AA9C' });
    // The two circles and the cross: Paper icons, the circles ringed in the dark button border.
    for (const name of ['Add Kurta a to a closet', 'Add Kurta a to bag']) {
      const circle = screen.getByRole('button', { name });
      expect(circle).toHaveStyle({ borderColor: '#4A3F37' });
      expect(coloursInside(circle)).toEqual(['#FFFCE3']);
    }
    expect(coloursInside(screen.getByRole('button', { name: 'Remove Kurta a from liked' }))).toEqual(['#FFFCE3']);

    await fireEvent.press(screen.getByRole('button', { name: 'Add Kurta a to a closet' }));
    const toast = await screen.findByText('Saved to Diwali looks');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(styleOf(painted(toast))).toMatchObject({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });
  });

  it("draws the bag circle's spinner and the saving line in Paper and the warm grey", async () => {
    let answer: (message: string | null) => void = () => undefined;
    onAddToBag.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await openIn('dark', [page(['a'])], { saving: 1 });
    await fireEvent.press(await screen.findByRole('button', { name: 'Add Kurta a to bag' }));
    expect(coloursInside(screen.getByRole('button', { name: 'Add Kurta a to bag', busy: true }))).toEqual(['#FFFCE3']);
    const saving = screen.getByText('Saving 1 like… It shows here once it is sent.');
    expect(saving).toHaveStyle({ color: '#B5AA9C' });
    expect(coloursInside(saving.parent as Element)).toEqual(['#B5AA9C', '#B5AA9C']);
    await act(async () => answer(null));
  });

  it('draws no light-only colour, and changes every colour the design changes', async () => {
    const light = await listTree('light');
    const dark = await listTree('dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });

  it('draws the loading tiles in the dark placeholder', async () => {
    const answers = heldAnswers([page(['a'])]);
    const view = await openIn('dark', answers);
    const loading = screen.getByTestId('liked-loading');
    for (const tile of loading.children) {
      if (typeof tile !== 'string') expect(tile).toHaveStyle({ backgroundColor: '#241D19' });
    }
    expect(findLightOnlyColours(view.toJSON() as HostTree)).toEqual([]);
    await act(async () => answers.release());
  });
});

describe('Liked Stuff empty in dark (S-21)', () => {
  it('draws the circle, the heart, the text and Start swiping in the dark colours', async () => {
    await openIn('dark', [page([])]);
    const title = await screen.findByText('Nothing liked yet!');
    expect(styleOf(painted(screen.getByRole('header', { name: 'Liked Stuff' })))).toMatchObject({
      backgroundColor: '#0E0B09',
    });
    expect(title).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Swipe right on anything you love and it will wait for you here.')).toHaveStyle({
      color: '#D9CFC2',
    });
    const circle = (title.parent as Element).children[0] as Element;
    expect(circle).toHaveStyle({ backgroundColor: '#241D19' });
    expect(coloursInside(circle)).toEqual(['#FFFCE3']);
    expect(screen.getByRole('button', { name: 'Start swiping' })).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(screen.getByText('Start swiping')).toHaveStyle({ color: '#17120E' });
  });

  it('draws no light-only colour, and changes every colour the design changes', async () => {
    const light = await emptyTree('light');
    const dark = await emptyTree('dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    expect(diffColours(light, dark)).toEqual([]);
  });
});
