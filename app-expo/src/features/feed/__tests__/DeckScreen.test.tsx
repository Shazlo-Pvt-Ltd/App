import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking, Text } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';

import { AppError } from '../../../infrastructure/graphql/errors';
import { initI18n } from '../../../lib/i18n';
import type { DeckQuery } from '../api/feed';
import type { DeckCard, DeckStatus } from '../domain/deck';
import { NO_FILTERS } from '../domain/filters';
import { discoverCollection } from '../filters/discoverCollection';
import { feedFilters } from '../filters/feedFilterStore';
import type { CardProduct } from '../../../ui';
import { DeckScreen } from '../screens/DeckScreen';

const mockDeck = {
  cards: [] as DeckCard<CardProduct>[],
  status: 'loading' as DeckStatus,
  full: false,
  offline: false,
  swipe: jest.fn(() => 'swiped'),
  hold: jest.fn((): unknown => mockHeld),
  retry: jest.fn(),
  reload: jest.fn(),
};
const mockHeld = { commit: jest.fn(() => 'swiped'), restore: jest.fn() };
let mockSession: { status: string; uid?: string } = { status: 'customer', uid: 'u1' };
const mockRestart = jest.fn(() => Promise.resolve());

let mockDeckQuery: DeckQuery | undefined;
jest.mock('../hooks/useDeck', () => ({
  useDeck: (query: DeckQuery) => {
    mockDeckQuery = query;
    return mockDeck;
  },
}));
jest.mock('../api/feedRestart', () => ({ restartFeed: () => mockRestart() }));
jest.mock('../../../session/SessionProvider', () => ({ useSessionState: () => mockSession }));
jest.mock('@apollo/client/react', () => ({
  ...jest.requireActual('@apollo/client/react'),
  useApolloClient: () => ({}),
}));

beforeAll(() => {
  initI18n();
});

function product(id: string, overrides: Partial<CardProduct> = {}): CardProduct {
  return {
    id,
    title: `Kurta ${id}`,
    brandName: 'Label',
    vendor: { name: 'Store' },
    images: [{ url: `https://img.example/${id}.jpg`, position: 0 }],
    variants: [
      { id: `${id}-s`, size: 'S', pricePaise: 149_900, mrpPaise: 199_900, inStock: true },
      { id: `${id}-m`, size: 'M', pricePaise: 149_900, mrpPaise: 199_900, inStock: false },
    ],
    minPricePaise: 149_900,
    buyable: true,
    externalUrl: null,
    shareUrl: `https://www.shazlo.store/p/kurta-${id}--${id}`,
    ...overrides,
  };
}

const cardOf = (p: CardProduct, position = 0): DeckCard<CardProduct> => ({ product: p, slateId: 's1', position });

const handlers = {
  onProfile: jest.fn(),
  onJoin: jest.fn(),
  renderDetails: jest.fn((id: string) => <Text>Sections of {id}</Text>),
  onAddToBag: jest.fn(() => Promise.resolve({ ok: true, message: 'Added to your bag' })),
  onSaveToCloset: jest.fn(() =>
    Promise.resolve<{ saved: boolean; message: string | null }>({ saved: true, message: 'Saved to Diwali looks' }),
  ),
  onOpenFilters: jest.fn(),
};

// As in the app's root layout: gestures need this view above them.
const open = () =>
  render(
    <GestureHandlerRootView>
      <DeckScreen {...handlers} />
    </GestureHandlerRootView>,
  );
const topCard = () => screen.getByTestId('deck-top-card');
const act$ = (name: string) =>
  act(async () => {
    fireEvent(topCard(), 'accessibilityAction', { nativeEvent: { actionName: name } });
    await Promise.resolve();
  });

/** A finger dragging the top card sideways and letting go. */
const drag = (translationX: number) =>
  act(async () => {
    const pan = createGestureController('deck-pan');
    const at = { translationX, translationY: 0, velocityX: 0, velocityY: 0 };
    pan.begin();
    pan.activate();
    pan.update(at);
    pan.end(at);
    await Promise.resolve();
  });

beforeEach(() => {
  jest.clearAllMocks();
  mockSession = { status: 'customer', uid: 'u1' };
  Object.assign(mockDeck, { cards: [], status: 'loading', full: false, offline: false });
  mockDeck.swipe.mockReturnValue('swiped');
  mockDeck.hold.mockReturnValue(mockHeld);
  feedFilters.clearAll();
  discoverCollection.set('WOMEN');
});

describe('Discover deck', () => {
  it("asks the deck for the collection with that collection's own filters, kept on the phone (P5)", async () => {
    feedFilters.set('WOMEN', { ...NO_FILTERS, colors: ['BLUE'] });
    await open();
    expect(mockDeckQuery).toEqual({ gender: 'WOMEN', filters: { ...NO_FILTERS, colors: ['BLUE'] } });

    await fireEvent.press(screen.getByRole('tab', { name: 'MAN' }));
    expect(mockDeckQuery).toEqual({ gender: 'MEN', filters: NO_FILTERS });

    await act(async () => feedFilters.set('MEN', { ...NO_FILTERS, maxPricePaise: 300_000 }));
    expect(mockDeckQuery).toEqual({ gender: 'MEN', filters: { ...NO_FILTERS, maxPricePaise: 300_000 } });

    await act(async () => feedFilters.clearAll());
    expect(mockDeckQuery).toEqual({ gender: 'MEN', filters: NO_FILTERS });
  });

  it('shows the collection chosen elsewhere, as a store opened from the Stores tab does (P5)', async () => {
    await open();
    await act(async () => discoverCollection.set('MEN'));
    expect(mockDeckQuery).toEqual({ gender: 'MEN', filters: NO_FILTERS });
    expect(screen.getByRole('tab', { name: 'MAN', selected: true })).toBeTruthy();
    await fireEvent.press(screen.getByRole('tab', { name: 'WOMAN' }));
    expect(discoverCollection.get()).toBe('WOMEN');
  });

  it('opens Filters for the collection on screen, saying how many filters are on (P5)', async () => {
    feedFilters.set('WOMEN', { ...NO_FILTERS, colors: ['BLUE', 'BLACK'], maxPricePaise: 300_000 });
    await open();
    expect(screen.getByText('2')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Filters, 2 on' }));
    expect(handlers.onOpenFilters).toHaveBeenCalledWith('WOMEN');

    await fireEvent.press(screen.getByRole('tab', { name: 'MAN' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    expect(handlers.onOpenFilters).toHaveBeenLastCalledWith('MEN');
  });

  it('shows a dark chip for each filter that is on, then the plain ones, as designed (P5)', async () => {
    feedFilters.set('WOMEN', { ...NO_FILTERS, colors: ['BLUE'], maxPricePaise: 300_000 });
    await open();
    const chips = screen
      .getAllByRole('button')
      .map((button) => button.props.accessibilityLabel as string)
      .filter((name) => /selected|^(Stores|Price|Product|Color|Location)$/.test(name));
    expect(chips).toEqual([
      'Price: Under ₹3k, selected. Tap to change',
      'Color: Blue, selected. Tap to change',
      'Stores',
      'Product',
      'Location',
    ]);
    expect(screen.getByText('Under ₹3k')).toBeTruthy();
    expect(screen.getByText('Blue')).toBeTruthy();
  });

  it('names every kind of filter on its chip (P5)', async () => {
    feedFilters.set('WOMEN', {
      minPricePaise: 100_000,
      maxPricePaise: null,
      minDiscountPercent: 20,
      stores: [
        { kind: 'LABEL', brand: 'Demo Label', name: 'Demo Label' },
        { kind: 'LOCAL', vendorId: 'v1', name: 'Fasino' },
      ],
      categories: [{ slug: 'kurtas', name: 'Kurtas' }],
      colors: ['MULTICOLOUR', 'BLUE', 'PINK'],
      materials: ['cotton'],
      cities: ['Ahmedabad'],
    });
    feedFilters.set('MEN', { ...NO_FILTERS, minPricePaise: 100_000, maxPricePaise: 255_000 });
    await open();
    for (const text of ['₹1k+', '20%+ off', 'Fasino +1', 'Kurtas', 'Multicolour +2', 'Cotton', 'Ahmedabad']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    await fireEvent.press(screen.getByRole('tab', { name: 'MAN' }));
    expect(screen.getByText('₹1k – ₹2,550')).toBeTruthy();
  });

  it('opens Filters on the tab of the chip tapped, dark or plain (P5)', async () => {
    feedFilters.set('WOMEN', { ...NO_FILTERS, colors: ['BLUE'] });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Color: Blue, selected. Tap to change' }));
    expect(handlers.onOpenFilters).toHaveBeenLastCalledWith('WOMEN', 'color');
    await fireEvent.press(screen.getByRole('button', { name: 'Stores' }));
    expect(handlers.onOpenFilters).toHaveBeenLastCalledWith('WOMEN', 'stores');
  });

  it("clears one filter with its chip's ✕, keeping the others and the other collection's (P5)", async () => {
    feedFilters.set('WOMEN', { ...NO_FILTERS, colors: ['BLUE'], maxPricePaise: 300_000 });
    feedFilters.set('MEN', { ...NO_FILTERS, colors: ['BLACK'] });
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Clear the Color filter' }));
    expect(handlers.onOpenFilters).not.toHaveBeenCalled();
    expect(feedFilters.get('WOMEN')).toEqual({ ...NO_FILTERS, maxPricePaise: 300_000 });
    expect(feedFilters.get('MEN')).toEqual({ ...NO_FILTERS, colors: ['BLACK'] });
    expect(mockDeckQuery).toEqual({ gender: 'WOMEN', filters: { ...NO_FILTERS, maxPricePaise: 300_000 } });
    expect(screen.getByRole('button', { name: 'Color' })).toBeTruthy();
  });

  it('shows the waiting card while loading', async () => {
    await open();
    expect(screen.getByTestId('deck-skeleton')).toBeTruthy();
  });

  it("shows the top card's brand, title, sizes and price as designed", async () => {
    mockDeck.cards = [cardOf(product('a')), cardOf(product('b'), 1)];
    mockDeck.status = 'ready';
    await open();
    expect(screen.getAllByText('Kurta a').length).toBeGreaterThan(0);
    expect(screen.getAllByText('₹1,499').length).toBeGreaterThan(0);
    expect(screen.getAllByText('25% off').length).toBeGreaterThan(0);
    expect(screen.getAllByLabelText('M, sold out').length).toBeGreaterThan(0);
  });

  it('offers Share on the top card only, with its own link', async () => {
    mockDeck.cards = [cardOf(product('a')), cardOf(product('b'), 1)];
    mockDeck.status = 'ready';
    await open();
    const share = screen.getAllByRole('button', { name: 'Share' });
    expect(share).toHaveLength(1);
    await fireEvent.press(share[0]!);
    expect(screen.getByText('shazlo.store/p/kurta-a--a')).toBeTruthy();
  });

  it('likes and passes through the same path as a finger', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('like');
    await act$('pass');
    expect(mockDeck.swipe.mock.calls).toEqual([['LIKE'], ['DISLIKE']]);
  });

  it('likes when a finger drags the card far enough right', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await drag(600);
    expect(mockDeck.swipe).toHaveBeenCalledWith('LIKE');
  });

  it('says why when the queue refuses a swipe', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    mockDeck.swipe.mockReturnValue('full');
    await open();
    await act$('like');
    expect(screen.getByText('Your swipes are still being saved. Try again in a moment.')).toBeTruthy();
  });

  it('asks for a size before adding to bag, and keeps the card', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('addToBag');
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(mockDeck.swipe).not.toHaveBeenCalled();
    expect(mockDeck.hold).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first, then swipe up.')).toBeTruthy();
  });

  it('does not add a size that was picked and then unpicked, even when it is the only size', async () => {
    const onlyXl = product('a', {
      variants: [{ id: 'a-xl', size: 'XL', pricePaise: 149_900, mrpPaise: 199_900, inStock: true }],
    });
    mockDeck.cards = [cardOf(onlyXl)];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Select XL')[0]!);
    await fireEvent.press(screen.getAllByLabelText('XL, selected')[0]!);
    await act$('addToBag');
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(mockDeck.hold).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first, then swipe up.')).toBeTruthy();
  });

  it('lets the card leave before the bag answers, and records CART only once it is in the bag', async () => {
    let answer: (result: { ok: boolean; message: string }) => void = () => undefined;
    handlers.onAddToBag.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);
    expect(screen.getAllByText('Size S picked · swipe up to add to bag').length).toBeGreaterThan(0);
    await act$('addToBag');
    expect(mockDeck.hold).toHaveBeenCalledWith('CART');
    expect(handlers.onAddToBag).toHaveBeenCalledWith('a-s');
    expect(mockHeld.commit).not.toHaveBeenCalled();
    await act(async () => answer({ ok: true, message: 'Added to your bag' }));
    expect(mockHeld.commit).toHaveBeenCalled();
    expect(mockHeld.restore).not.toHaveBeenCalled();
    expect(mockDeck.swipe).not.toHaveBeenCalled();
    expect(screen.getByText('Added to your bag')).toBeTruthy();
  });

  it('brings the card back and says why when the bag refuses', async () => {
    handlers.onAddToBag.mockResolvedValueOnce({ ok: false, message: 'That size just sold out.' });
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);
    await act$('addToBag');
    expect(mockHeld.restore).toHaveBeenCalled();
    expect(mockHeld.commit).not.toHaveBeenCalled();
    expect(screen.getByText('That size just sold out.')).toBeTruthy();
  });

  it('does not ask the bag when the queue cannot take the swipe', async () => {
    mockDeck.hold.mockReturnValue('full');
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);
    await act$('addToBag');
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(screen.getByText('Your swipes are still being saved. Try again in a moment.')).toBeTruthy();
  });

  it('saves to a closet with a down-swipe, recording SAVE only once the closet has it', async () => {
    let answer: (result: { saved: boolean; message: string | null }) => void = () => undefined;
    handlers.onSaveToCloset.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('save');
    expect(mockDeck.hold).toHaveBeenCalledWith('SAVE');
    expect(handlers.onSaveToCloset).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(mockHeld.commit).not.toHaveBeenCalled();
    await act(async () => answer({ saved: true, message: 'Saved to Diwali looks' }));
    expect(mockHeld.commit).toHaveBeenCalled();
    expect(mockHeld.restore).not.toHaveBeenCalled();
    expect(screen.getByText('Saved to Diwali looks')).toBeTruthy();
  });

  it('brings the card back when Save to closet is closed unsaved', async () => {
    handlers.onSaveToCloset.mockResolvedValueOnce({ saved: false, message: null });
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('save');
    await act(async () => undefined);
    expect(mockHeld.restore).toHaveBeenCalled();
    expect(mockHeld.commit).not.toHaveBeenCalled();
    expect(mockDeck.swipe).not.toHaveBeenCalled();
  });

  it("opens Create an account for a guest's down-swipe, and keeps the card", async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('save');
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onSaveToCloset).not.toHaveBeenCalled();
    expect(mockDeck.hold).not.toHaveBeenCalled();
  });

  it("opens Create an account for a guest's up-swipe, and keeps the card", async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('addToBag');
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onAddToBag).not.toHaveBeenCalled();
    expect(mockDeck.swipe).not.toHaveBeenCalled();
    expect(mockDeck.hold).not.toHaveBeenCalled();
  });

  it("opens a label's own page for a product sold elsewhere, then records the swipe", async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    mockDeck.cards = [cardOf(product('a', { buyable: false, externalUrl: 'https://label.example/a' }))];
    mockDeck.status = 'ready';
    await open();
    await act$('addToBag');
    expect(openURL).toHaveBeenCalledWith('https://label.example/a');
    expect(mockDeck.swipe).toHaveBeenCalledWith('CART');
  });

  it('turns the top card over to its details, pauses swiping, and turns it back', async () => {
    mockDeck.cards = [cardOf(product('a')), cardOf(product('b'), 1)];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Flip card for details').at(-1)!);
    expect(screen.getByText('Sections of a')).toBeTruthy();
    expect(handlers.renderDetails).toHaveBeenCalledWith('a');
    expect(screen.getByRole('header', { name: 'Kurta a' })).toBeTruthy();
    await act$('like');
    await drag(600);
    expect(mockDeck.swipe).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Flip back to photo' }));
    expect(screen.queryByText('Sections of a')).toBeNull();
    await act$('like');
    expect(mockDeck.swipe).toHaveBeenCalledWith('LIKE');
  });

  it('shows the price of the size picked on the back as on the front', async () => {
    const sized = product('a', {
      variants: [
        { id: 'a-s', size: 'S', pricePaise: 149_900, mrpPaise: 199_900, inStock: true },
        { id: 'a-m', size: 'M', pricePaise: 179_900, mrpPaise: 199_900, inStock: true },
      ],
    });
    mockDeck.cards = [cardOf(sized)];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Select M')[0]!);
    await fireEvent.press(screen.getAllByLabelText('Flip card for details').at(-1)!);
    expect(screen.getByText('₹1,799')).toBeTruthy();
    expect(screen.getByText('10% off')).toBeTruthy();
  });

  it('shows the offline notice while cards remain', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    mockDeck.offline = true;
    await open();
    expect(screen.getByText('You are offline. You are swiping pieces already saved on your phone.')).toBeTruthy();
  });

  it('offers to start again when everything is seen, and reloads after Core restarts the feed', async () => {
    mockDeck.status = 'seen_all';
    await open();
    expect(screen.getByRole('header', { name: 'You have seen it all' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(mockRestart).toHaveBeenCalled();
    expect(mockDeck.reload).toHaveBeenCalled();
  });

  it('offers to change the filters when everything is seen (P5)', async () => {
    mockDeck.status = 'seen_all';
    await open();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Change filters' }));
    expect(handlers.onOpenFilters).toHaveBeenCalledWith('WOMEN');
  });

  it('says when nothing new matches the filters, and offers to clear or change them or start again (P5)', async () => {
    // Core cannot say whether nothing matches or everything that does was swiped: the screen says both.
    feedFilters.set('WOMEN', { ...NO_FILTERS, minDiscountPercent: 50 });
    feedFilters.set('MEN', { ...NO_FILTERS, colors: ['BLACK'] });
    mockDeck.status = 'seen_all';
    await open();
    expect(screen.getByRole('header', { name: 'Nothing new matches these filters' })).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'You have seen it all' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Change filters' }));
    expect(handlers.onOpenFilters).toHaveBeenCalledWith('WOMEN');
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(mockRestart).toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Clear filters' }));
    expect(feedFilters.get('WOMEN')).toEqual(NO_FILTERS);
    expect(feedFilters.get('MEN')).toEqual({ ...NO_FILTERS, colors: ['BLACK'] });
    expect(mockDeckQuery).toEqual({ gender: 'WOMEN', filters: NO_FILTERS });
  });

  it('forgets the sizes picked before "Start swiping again", so a piece that comes back needs a fresh pick', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    const view = await open();
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);

    Object.assign(mockDeck, { cards: [], status: 'seen_all' });
    await view.rerender(
      <GestureHandlerRootView>
        <DeckScreen {...handlers} />
      </GestureHandlerRootView>,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(mockDeck.reload).toHaveBeenCalled();

    Object.assign(mockDeck, { cards: [cardOf(product('a'))], status: 'ready' });
    await view.rerender(
      <GestureHandlerRootView>
        <DeckScreen {...handlers} />
      </GestureHandlerRootView>,
    );
    expect(screen.queryByText('Size S picked · swipe up to add to bag')).toBeNull();
    await act$('addToBag');
    expect(mockDeck.hold).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first, then swipe up.')).toBeTruthy();
  });

  it("never shows one person's size picks to the next person signed in on the phone", async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    const view = await open();
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);
    expect(screen.getAllByText('Size S picked · swipe up to add to bag').length).toBeGreaterThan(0);

    mockSession = { status: 'customer', uid: 'u2' };
    await view.rerender(
      <GestureHandlerRootView>
        <DeckScreen {...handlers} />
      </GestureHandlerRootView>,
    );
    expect(screen.queryByText('Size S picked · swipe up to add to bag')).toBeNull();
    await act$('addToBag');
    expect(mockDeck.hold).not.toHaveBeenCalled();
    expect(screen.getByText('Pick a size first, then swipe up.')).toBeTruthy();

    // The next person's own pick on another piece does not bring the first person's back.
    mockDeck.cards = [cardOf(product('b'))];
    await view.rerender(
      <GestureHandlerRootView>
        <DeckScreen {...handlers} />
      </GestureHandlerRootView>,
    );
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);
    mockDeck.cards = [cardOf(product('a'))];
    await view.rerender(
      <GestureHandlerRootView>
        <DeckScreen {...handlers} />
      </GestureHandlerRootView>,
    );
    expect(screen.queryByText('Size S picked · swipe up to add to bag')).toBeNull();
  });

  it("keeps a guest's size pick through signing up, because the account stays the same", async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    const view = await open();
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);

    mockSession = { status: 'customer', uid: 'g1' };
    await view.rerender(
      <GestureHandlerRootView>
        <DeckScreen {...handlers} />
      </GestureHandlerRootView>,
    );
    await act$('addToBag');
    expect(handlers.onAddToBag).toHaveBeenCalledWith('a-s');
  });

  it('does not reload when the restart fails, and says so', async () => {
    mockRestart.mockRejectedValueOnce(new AppError({ kind: 'network', code: 'network', message: 'offline' }));
    mockDeck.status = 'seen_all';
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(mockDeck.reload).not.toHaveBeenCalled();
    expect(screen.getByText('Could not start again. Try once more.')).toBeTruthy();
  });

  it('explains a pause while swipes are saved, and offers a retry after an error', async () => {
    mockDeck.status = 'saving';
    const view = await open();
    expect(screen.getByRole('header', { name: 'Saving your swipes…' })).toBeTruthy();
    await view.unmount();
    mockDeck.status = 'error';
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockDeck.retry).toHaveBeenCalled();
  });
});
