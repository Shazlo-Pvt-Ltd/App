import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, Text } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import { LIKED_CARD } from '../api/likedCard';
import { LikedCardScreen } from '../screens/LikedCardScreen';
import { answersFrom, heldAnswers, type HeldAnswers } from '../../../test/heldAnswers';
import { diffColours, findLightOnlyColours, renderInScheme, styleOf, type HostTree } from '../../../test/theme';
import type { ColorScheme } from '../../../ui';

let mockSession: { status: string } = { status: 'customer' };
jest.mock('../../../session/SessionProvider', () => ({ useSessionState: () => mockSession }));

beforeAll(() => {
  initI18n();
});

const handlers = {
  onBack: jest.fn(),
  onJoin: jest.fn(),
  onAddToBag: jest.fn((_variantId: string) => Promise.resolve({ ok: true, message: 'Added to your bag' })),
  renderDetails: jest.fn((id: string) => <Text>Sections of {id}</Text>),
  onSaveToCloset: jest.fn((_product: object) =>
    Promise.resolve<{ saved: boolean; message: string | null }>({ saved: true, message: 'Saved to Diwali looks' }),
  ),
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSession = { status: 'customer' };
});

function product(overrides: Record<string, unknown> = {}) {
  return {
    __typename: 'Product',
    id: 'a',
    title: 'Denim Shorts',
    brandName: 'MNS',
    vendor: { __typename: 'Vendor', id: 'v1', name: 'Store' },
    images: [{ __typename: 'ProductImage', url: 'https://img.example/a.jpg', position: 0 }],
    variants: [
      { __typename: 'Variant', id: 'a-s', size: 'S', pricePaise: 99_900, mrpPaise: 149_900, inStock: true },
      { __typename: 'Variant', id: 'a-m', size: 'M', pricePaise: 99_900, mrpPaise: 149_900, inStock: true },
    ],
    minPricePaise: 99_900,
    buyable: true,
    externalUrl: null,
    shareUrl: 'https://www.shazlo.store/p/denim-shorts--a',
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
    sizeGroup: 'bottoms',
    unit: 'cm',
    columns: ['waist', 'hip', 'inseam', 'length'],
    rows: [
      { __typename: 'SizeChartRow', size: 'S', values: [71, 96.5, 76, 101] },
      { __typename: 'SizeChartRow', size: 'M', values: [76, 101.5, 76, null] },
    ],
    photoUrl: null,
  },
};

const request = { query: LIKED_CARD, variables: { id: 'a' } };
const answer = (value: ReturnType<typeof product> | null): MockedResponse => ({
  request,
  result: { data: { product: value } },
});

const open = (mocks: MockedResponse[] | HeldAnswers, title?: string) =>
  render(
    <MockedProvider {...answersFrom(mocks)}>
      <LikedCardScreen productId="a" title={title} {...handlers} />
    </MockedProvider>,
  );
const addToBag = () => screen.getByRole('button', { name: 'Add to bag' });

describe('a liked piece on its card', () => {
  it('shows the card from Core under the way back to Liked Stuff', async () => {
    const answers = heldAnswers([answer(product(rated))]);
    await open(answers);
    expect(screen.getByTestId('liked-card-loading')).toBeTruthy();
    await act(async () => answers.release());
    expect(await screen.findByText('Denim Shorts')).toBeTruthy();
    expect(screen.getByText('₹999')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Liked Stuff' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalled();
  });

  it('is headed with the title it is given, such as Product for a shared link', async () => {
    await open([answer(product())], 'Product');
    await screen.findByText('Denim Shorts');
    expect(screen.getByRole('header', { name: 'Product' })).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Liked Stuff' })).toBeNull();
  });

  it('offers Add to closet and Add to bag under the card, 46 high', async () => {
    await open([answer(product())]);
    await screen.findByText('Denim Shorts');
    for (const name of ['Add to closet', 'Add to bag']) {
      expect(screen.getByRole('button', { name })).toHaveStyle({ minHeight: 46, borderRadius: 12 });
    }
  });

  it('offers Share with the link Core gave', async () => {
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Share' }));
    expect(screen.getByText('shazlo.store/p/denim-shorts--a')).toBeTruthy();
  });

  it('asks for a size before adding, then adds the size picked and says so', async () => {
    await open([answer(product())]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(addToBag());
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Select M' }));
    await fireEvent.press(addToBag());
    expect(handlers.onAddToBag).toHaveBeenCalledWith('a-m');
    expect(await screen.findByText('Added to your bag')).toBeTruthy();
  });

  it('does not add a size that was picked and then unpicked, even when it is the only size', async () => {
    await open([answer(product({ variants: [product().variants[0]] }))]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    await fireEvent.press(screen.getByRole('button', { name: 'S, selected' }));
    await fireEvent.press(addToBag());
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first.')).toBeTruthy();
  });

  it('cannot add twice while the bag is still answering', async () => {
    let finish: (result: { ok: boolean; message: string }) => void = () => undefined;
    handlers.onAddToBag.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await open([answer(product({ variants: [product().variants[0]] }))]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(screen.getByRole('button', { name: 'Select S' }));
    await fireEvent.press(addToBag());
    await fireEvent.press(screen.getByRole('button', { busy: true }));
    expect(handlers.onAddToBag).toHaveBeenCalledTimes(1);
    await act(async () => finish({ ok: false, message: 'That size just sold out.' }));
    expect(screen.getByText('That size just sold out.')).toBeTruthy();
  });

  it('saves the piece to a closet and says where', async () => {
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to closet' }));
    expect(handlers.onSaveToCloset).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(await screen.findByText('Saved to Diwali looks')).toBeTruthy();
  });

  it('asks a guest to join when they save to a closet', async () => {
    mockSession = { status: 'guest' };
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Add to closet' }));
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onSaveToCloset).not.toHaveBeenCalled();
  });

  it('asks a guest to join, and adds nothing', async () => {
    mockSession = { status: 'guest' };
    await open([answer(product())]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(screen.getByRole('button', { name: 'Select M' }));
    await fireEvent.press(addToBag());
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
  });

  it("offers the label's own site for a piece sold there", async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    mockSession = { status: 'guest' };
    await open([answer(product({ buyable: false, externalUrl: 'https://label.example/a' }))]);
    await fireEvent.press(await screen.findByRole('button', { name: "Buy on the label's site" }));
    expect(openURL).toHaveBeenCalledWith('https://label.example/a');
    expect(handlers.onJoin).not.toHaveBeenCalled();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
  });

  it('neither offers nor opens a link that is not a web page', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await open([answer(product({ buyable: false, externalUrl: 'tel:+919876543210' }))]);
    await screen.findByText('Denim Shorts');
    expect(screen.queryByRole('button', { name: "Buy on the label's site" })).toBeNull();
    await fireEvent.press(addToBag());
    expect(screen.getByText('This piece is sold out.')).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
  });

  it('says so when every size is sold out', async () => {
    const soldOut = product().variants.map((variant) => ({ ...variant, inStock: false }));
    await open([answer(product({ variants: soldOut }))]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(addToBag());
    expect(screen.getByText('This piece is sold out.')).toBeTruthy();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
  });

  it('turns over to its details and back', async () => {
    await open([answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Flip card for details' }));
    expect(screen.getByText('Sections of a')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Flip back to photo' }));
    expect(screen.queryByText('Sections of a')).toBeNull();
  });

  it('turns to its size guide from the Size guide link, and Close turns it back', async () => {
    await open([answer(product(rated))]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Size guide' }));
    expect(screen.getByRole('header', { name: 'Size guide' })).toBeTruthy();
    expect(screen.getByText('Denim Shorts · in cm')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Select M' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('header', { name: 'Size guide' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Select M' })).toBeTruthy();
  });

  it('offers no Size guide for a piece without a size chart', async () => {
    await open([answer(product())]);
    await screen.findByText('Denim Shorts');
    expect(screen.queryByRole('button', { name: 'Size guide' })).toBeNull();
  });

  it('says when the piece is gone, and offers to try again when it cannot load', async () => {
    const gone = await open([answer(null)]);
    expect(await screen.findByText('This piece is no longer available.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    await gone.unmount();
    await open([{ request, error: new Error('down') }, answer(product())]);
    await fireEvent.press(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Denim Shorts')).toBeTruthy();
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

const openIn = (scheme: ColorScheme, mocks: MockedResponse[] | HeldAnswers) =>
  renderInScheme(
    <MockedProvider {...answersFrom(mocks)}>
      <LikedCardScreen productId="a" {...handlers} />
    </MockedProvider>,
    scheme,
  );

/** The card with its toast up, drawn in `scheme`; then unmounted. */
async function cardTree(scheme: ColorScheme): Promise<HostTree> {
  const view = await openIn(scheme, [answer(product(rated))]);
  await screen.findByText('Denim Shorts');
  await fireEvent.press(addToBag());
  await screen.findByText('Pick a size first.');
  const tree = view.toJSON() as HostTree;
  await view.unmount();
  return tree;
}

describe('a liked piece on its card, in dark', () => {
  it('draws the page in Ink and the toast in its own dark pair', async () => {
    await openIn('dark', [answer(product())]);
    await screen.findByText('Denim Shorts');
    expect(styleOf(painted(screen.getByRole('header', { name: 'Liked Stuff' })))).toMatchObject({
      backgroundColor: '#0E0B09',
    });
    await fireEvent.press(addToBag());
    const toast = screen.getByText('Pick a size first.');
    expect(toast).toHaveStyle({ color: '#FFFCE3' });
    expect(styleOf(painted(toast))).toMatchObject({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });
  });

  it('keeps the toast text white on the dark toast in light', async () => {
    await open([answer(product())]);
    await screen.findByText('Denim Shorts');
    await fireEvent.press(addToBag());
    expect(screen.getByText('Pick a size first.')).toHaveStyle({ color: '#FFFFFF' });
  });

  it('draws the loading card in the dark placeholder', async () => {
    const answers = heldAnswers([answer(product())]);
    const view = await openIn('dark', answers);
    expect(screen.getByTestId('liked-card-loading')).toHaveStyle({ backgroundColor: '#241D19' });
    expect(findLightOnlyColours(view.toJSON() as HostTree)).toEqual([]);
    await act(async () => answers.release());
  });

  it('draws no light-only colour, and changes every colour the design changes', async () => {
    const light = await cardTree('light');
    const dark = await cardTree('dark');
    expect(findLightOnlyColours(dark)).toEqual([]);
    // The card's front keeps its colours in dark (S-12: white text on the photo, the fixed ink on the
    // white chips); src/ui's own tests check it. Everything around it changes.
    expect(diffColours(light, dark, { allow: { testIDs: ['liked-card-area'] } })).toEqual([]);
    const kept = diffColours(light, dark).filter((found) => 'value' in found);
    expect(kept.length).toBeGreaterThan(0);
    for (const found of kept) {
      expect(found.path).toMatch(/^\/0:RNCSafeAreaView\/1:View\//);
      expect(['#FFFFFF', '#111111']).toContain(found.value);
    }
  });
});
