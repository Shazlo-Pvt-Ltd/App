import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { graphql } from '../../../infrastructure/graphql/gql';
import { initI18n } from '../../../lib/i18n';
import { stillAsking } from '../../../test/apollo';
import { LIKED_PAGE, LIKED_PRODUCTS } from '../api/liked';
import { LikedScreen } from '../screens/LikedScreen';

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

const removal = (id: string, ok = true): MockedResponse => ({
  request: { query: LIKE_REMOVE, variables: { productId: id } },
  ...(ok ? { result: { data: { likeRemove: true } } } : { error: new Error('offline') }),
});

const onStartSwiping = jest.fn();
const onOpen = jest.fn();
interface Shown {
  visit?: number;
  saving?: number;
  notKept?: number;
}
const cache = { current: createCache() };
beforeEach(() => {
  cache.current = createCache();
});
/** The screen inside one provider; render it again with other numbers to update it in place. */
const screenWith = (mocks: MockedResponse[], { visit = 1, saving = 0, notKept = 0 }: Shown = {}) => (
  <MockedProvider mocks={mocks} cache={cache.current}>
    <LikedScreen visit={visit} saving={saving} notKept={notKept} onStartSwiping={onStartSwiping} onOpen={onOpen} />
  </MockedProvider>
);
const open = (mocks: MockedResponse[], shown?: Shown) => render(screenWith(mocks, shown));

const many = (from: number, count: number) => Array.from({ length: count }, (_, i) => `p${from + i}`);

describe('Liked Stuff', () => {
  it('shows a placeholder while Core is asked', async () => {
    await open([stillAsking(page(['a', 'b', 'c']))]);
    expect(screen.getByTestId('liked-loading')).toBeTruthy();
  });

  it("shows Core's liked pieces with brand, sizes, price and how many", async () => {
    await open([page(['a', 'b', 'c'])]);
    expect(await screen.findByText('Kurta a')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Liked Stuff' })).toBeTruthy();
    expect(screen.getByText('3 items')).toBeTruthy();
    expect(screen.getAllByLabelText('S, sold out')).toHaveLength(3);
    expect(screen.getAllByText('₹999')).toHaveLength(3);
    expect(screen.getAllByText('33% off')).toHaveLength(3);
  });

  it("opens a piece's card from its photo, and from its bag button to pick a size there", async () => {
    await open([page(['a'])]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Open Kurta a card' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Add Kurta a to bag' }));
    expect(onOpen.mock.calls).toEqual([['a'], ['a']]);
  });

  it('says "1 item" for one', async () => {
    await open([page(['a'])]);
    expect(await screen.findByText('1 item')).toBeTruthy();
  });

  it('invites to start swiping when nothing is liked', async () => {
    await open([page([])]);
    expect(await screen.findByText('Nothing liked yet!')).toBeTruthy();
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

  it('offers to try again when the list cannot load, and says when the phone is offline', async () => {
    await open([{ request: page([]).request, error: new Error('down') }, page(['a'])]);
    expect(await screen.findByText(/Could not load your liked pieces|You are offline/)).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Kurta a')).toBeTruthy();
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
    expect(screen.queryByText(/Saving/)).toBeNull();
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
