import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AppState, Linking, processColor, Text } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';

import { AppError } from '../../../infrastructure/graphql/errors';
import { initI18n } from '../../../lib/i18n';
import { diffColours, findLightOnlyColours, renderInScheme, styleOf, type HostTree } from '../../../test/theme';
import type { DeckCard, DeckStatus } from '../domain/deck';
import type { CardProduct, ColorScheme } from '../../../ui';
import {
  DEFAULT_FILTERS,
  type FeedCollection,
  type FeedFilters,
  type FeedInputValue,
  type OfferedFilters,
  type StoreScope,
} from '../domain/filters';
import { createFeedFiltersStore, type FeedFiltersStore } from '../hooks/useFeedFilters';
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
  sendSwipes: jest.fn(() => Promise.resolve()),
};
const mockHeld = { commit: jest.fn(() => 'swiped'), restore: jest.fn() };
let mockSession: { status: string; uid?: string; failure?: string } = { status: 'customer', uid: 'u1' };
const mockRestart = jest.fn(() => Promise.resolve());
/** The FeedInput the deck is asked for, and whether it is in front. */
const mockUseDeck = jest.fn((_input: FeedInputValue, _options: { active?: boolean }) => mockDeck);
/** Me.gender, read once a customer is signed in. */
const mockViewerGender = jest.fn((): Promise<string> => Promise.resolve('UNSPECIFIED'));
/** What a collection offers, asked after WOMEN or MEN is picked in the top bar; it never answers unless told. */
const mockOffered = jest.fn((_filters: FeedFilters): Promise<OfferedFilters> => new Promise(() => undefined));

jest.mock('../hooks/useDeck', () => ({
  useDeck: (input: FeedInputValue, options: { active?: boolean }) => mockUseDeck(input, options),
}));
/** A real filters store per test, over the fake memory below, in place of the app's one. */
let mockFiltersStore: FeedFiltersStore;
jest.mock('../hooks/useFeedFilters', () => {
  const actual = jest.requireActual<typeof import('../hooks/useFeedFilters')>('../hooks/useFeedFilters');
  return { ...actual, useFeedFilters: () => actual.useFeedFilters(mockFiltersStore) };
});
jest.mock('../api/feedRestart', () => ({ restartFeed: () => mockRestart() }));
jest.mock('../api/viewerGender', () => ({ fetchViewerGender: () => mockViewerGender() }));
jest.mock('../api/filterOptions', () => ({
  ...jest.requireActual('../api/filterOptions'),
  fetchOfferedFilters: (_client: unknown, filters: FeedFilters) => mockOffered(filters),
}));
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
    // As Core sends a piece with under 3 approved reviews and no size chart.
    rating: null,
    sizeChart: null,
    ...overrides,
  };
}

const rated: Partial<CardProduct> = {
  rating: { average: 4.6, count: 4000 },
  sizeChart: {
    sizeGroup: 'tops',
    unit: 'cm',
    columns: ['chest', 'shoulder', 'sleeve', 'length'],
    rows: [
      { size: 'S', values: [91.5, 38, 60, 66] },
      { size: 'M', values: [96.5, 40, 61, null] },
    ],
    photoUrl: null,
  },
};

const cardOf = (p: CardProduct, position = 0): DeckCard<CardProduct> => ({ product: p, slateId: 's1', position });

/** Each person's last collection on this phone, as the device memory keeps it. */
const remembered = new Map<string, FeedCollection>();
const collectionMemory = {
  read: jest.fn((uid: string) => remembered.get(uid) ?? null),
  write: jest.fn((uid: string, collection: FeedCollection) => void remembered.set(uid, collection)),
  forget: jest.fn((uid: string) => void remembered.delete(uid)),
};
/** The deck as the screen last asked for it. */
const askedFor = (gender: 'WOMEN' | 'MEN') => [{ gender }, { active: true }];
const genders = () => mockUseDeck.mock.calls.map(([input]) => input.gender);

const handlers = {
  onProfile: jest.fn(),
  onJoin: jest.fn(),
  coinsEnabled: false,
  coinCount: 0,
  renderDetails: jest.fn((id: string) => <Text>Sections of {id}</Text>),
  onAddToBag: jest.fn(() => Promise.resolve({ ok: true, message: 'Added to your bag' })),
  onSaveToCloset: jest.fn(() =>
    Promise.resolve<{ saved: boolean; message: string | null }>({ saved: true, message: 'Saved to Diwali looks' }),
  ),
  onOpenFilters: jest.fn(),
  onCollectionPicked: jest.fn(),
  onRetrySession: jest.fn(),
};

type Props = Partial<typeof handlers> & { active?: boolean; store?: StoreScope | null };

// As in the app's root layout: gestures need this view above them.
const deckScreen = (props: Props = {}) => (
  <GestureHandlerRootView>
    <DeckScreen {...handlers} {...props} />
  </GestureHandlerRootView>
);
const open = (props: Props = {}) => render(deckScreen(props));

const VENDOR_ID = '0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e';
const localStore: StoreScope = { kind: 'LOCAL', vendorId: VENDOR_ID, name: 'Bombay Closet' };
const labelStore: StoreScope = { kind: 'LABEL', brand: 'Zara', name: 'Zara' };
/** Filters' Show results, after the deck is on screen (the store is bound to the person by then). */
const applyFilters = (next: Partial<typeof DEFAULT_FILTERS>) =>
  act(async () => mockFiltersStore.setFilters({ ...mockFiltersStore.getSnapshot().filters, ...next }));
const topCard = () => screen.getByTestId('deck-top-card');
const isSelected = (name: 'WOMEN' | 'MEN') =>
  screen.getByRole('tab', { name }).props.accessibilityState.selected as boolean;
/** The swipe actions a screen reader is offered on the top card. */
const swipeActions = () => (topCard().props.accessibilityActions as { name: string }[]).map((action) => action.name);
const act$ = (name: string) =>
  act(async () => {
    fireEvent(topCard(), 'accessibilityAction', { nativeEvent: { actionName: name } });
    await Promise.resolve();
  });

/** The app goes to the background and comes back to the front. */
const backToFront = () =>
  act(async () => {
    const listeners = (AppState.addEventListener as jest.Mock).mock.calls
      .filter(([type]) => type === 'change')
      .map(([, listener]) => listener as (state: string) => void);
    expect(listeners.length).toBeGreaterThan(0);
    listeners.forEach((listener) => listener('background'));
    listeners.forEach((listener) => listener('active'));
    await Promise.resolve();
  });
const offline = () => new AppError({ kind: 'network', code: 'network', message: 'offline' });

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
  mockViewerGender.mockImplementation(() => Promise.resolve('UNSPECIFIED'));
  mockOffered.mockImplementation(() => new Promise(() => undefined));
  remembered.clear();
  mockFiltersStore = createFeedFiltersStore(collectionMemory);
});

describe('Discover deck', () => {
  it('shows the waiting card while loading', async () => {
    await open();
    expect(screen.getByTestId('deck-skeleton')).toBeTruthy();
  });

  it("shows the top card's brand, title, sizes and price as designed", async () => {
    mockDeck.cards = [cardOf(product('a', rated)), cardOf(product('b'), 1)];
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

  it("opens Join Shazlo for a guest's down-swipe, and keeps the card", async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('save');
    expect(handlers.onJoin).toHaveBeenCalled();
    expect(handlers.onSaveToCloset).not.toHaveBeenCalled();
    expect(mockDeck.hold).not.toHaveBeenCalled();
  });

  it("opens Join Shazlo for a guest's up-swipe, and keeps the card", async () => {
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

  it('opens nothing and keeps the card when the link is not a web page', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    mockDeck.cards = [cardOf(product('a', { buyable: false, externalUrl: 'tel:+919876543210' }))];
    mockDeck.status = 'ready';
    await open();
    await act$('addToBag');
    expect(screen.getByText('This piece is sold out.')).toBeTruthy();
    expect(openURL).not.toHaveBeenCalled();
    expect(mockDeck.swipe).not.toHaveBeenCalled();
  });

  it('turns the top card over to its details, pauses swiping, and turns it back', async () => {
    mockDeck.cards = [cardOf(product('a')), cardOf(product('b'), 1)];
    mockDeck.status = 'ready';
    await open();
    expect(swipeActions()).toEqual(['like', 'pass', 'addToBag', 'save']);
    await fireEvent.press(screen.getAllByLabelText('Flip card for details').at(-1)!);
    expect(screen.getByText('Sections of a')).toBeTruthy();
    expect(handlers.renderDetails).toHaveBeenCalledWith('a');
    expect(screen.getByRole('header', { name: 'Kurta a' })).toBeTruthy();
    expect(swipeActions()).toEqual([]);
    expect(topCard().props.accessibilityHint).toBeUndefined();
    await act$('like');
    await drag(600);
    expect(mockDeck.swipe).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Flip back to photo' }));
    expect(screen.queryByText('Sections of a')).toBeNull();
    expect(swipeActions()).toEqual(['like', 'pass', 'addToBag', 'save']);
    expect(topCard().props.accessibilityHint).toBe(
      'Swipe right to like, left to pass, up to add to bag, down to save to a closet',
    );
    await act$('like');
    expect(mockDeck.swipe).toHaveBeenCalledWith('LIKE');
  });

  it('opens the size guide from the top card, pauses swiping while it shows, and closes back to the photo', async () => {
    mockDeck.cards = [cardOf(product('a', rated)), cardOf(product('b', rated), 1)];
    mockDeck.status = 'ready';
    await open();
    // Only the top card offers the link; the one behind it takes no taps.
    const link = screen.getAllByRole('button', { name: 'Size guide' });
    expect(link).toHaveLength(1);
    await fireEvent.press(link[0]!);
    expect(screen.getByRole('header', { name: 'Size guide' })).toBeTruthy();
    expect(screen.getByText('Kurta a · in cm')).toBeTruthy();
    expect(swipeActions()).toEqual([]);
    expect(topCard().props.accessibilityHint).toBeUndefined();
    await act$('like');
    await act$('addToBag');
    await drag(600);
    expect(mockDeck.swipe).not.toHaveBeenCalled();
    expect(mockDeck.hold).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('header', { name: 'Size guide' })).toBeNull();
    expect(swipeActions()).toEqual(['like', 'pass', 'addToBag', 'save']);
    await drag(600);
    expect(mockDeck.swipe).toHaveBeenCalledWith('LIKE');
  });

  it('offers no Size guide link on a piece without a size chart', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    expect(screen.queryByRole('button', { name: 'Size guide' })).toBeNull();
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
    expect(screen.queryByText('10% off')).toBeNull();
  });

  it('shows the offline notice while cards remain', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    mockDeck.offline = true;
    await open();
    expect(
      screen.getByText('You are offline. Keep swiping: we save your swipes and send them when you are back.'),
    ).toBeTruthy();
  });

  it('says so when it is offline with nothing left to swipe, offers Try again, and promises no swiping', async () => {
    mockDeck.status = 'offline';
    mockDeck.offline = true;
    await open();
    expect(screen.queryByTestId('deck-skeleton')).toBeNull();
    expect(screen.getByRole('header', { name: 'You are offline' })).toBeTruthy();
    expect(
      screen.getByText('New pieces load when you are back online. Check your connection, then try again.'),
    ).toBeTruthy();
    expect(
      screen.queryByText('You are offline. Keep swiping: we save your swipes and send them when you are back.'),
    ).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    expect(mockDeck.retry).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['offline', 'You are offline'],
    ['service_unavailable', 'Could not load new pieces'],
  ])(
    'says so when the session could not start (%s), and Try again starts it rather than the feed',
    async (failure, title) => {
      mockSession = { status: 'error', failure };
      await open();
      expect(screen.queryByTestId('deck-skeleton')).toBeNull();
      expect(screen.getByRole('header', { name: title })).toBeTruthy();
      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
      expect(handlers.onRetrySession).toHaveBeenCalledTimes(1);
      expect(mockDeck.retry).not.toHaveBeenCalled();
    },
  );

  it.each(['offline', 'error'] as const)(
    'loads an empty deck again by itself when the app comes back to the front (%s)',
    async (status) => {
      mockDeck.status = status;
      mockDeck.offline = status === 'offline';
      await open();
      expect(mockDeck.retry).not.toHaveBeenCalled();
      await backToFront();
      expect(mockDeck.retry).toHaveBeenCalledTimes(1);
    },
  );

  it('does not reload by itself on coming back to the front while cards remain or everything is seen', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    mockDeck.offline = true;
    const view = await open();
    await backToFront();
    await view.unmount();
    Object.assign(mockDeck, { cards: [], status: 'seen_all', offline: false });
    await open();
    await backToFront();
    expect(mockDeck.retry).not.toHaveBeenCalled();
  });

  it('offers to start again when everything is seen, and reloads after Core restarts the feed', async () => {
    mockDeck.status = 'seen_all';
    await open();
    expect(screen.getByRole('header', { name: 'You have seen it all' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(mockRestart).toHaveBeenCalled();
    expect(mockDeck.reload).toHaveBeenCalled();
  });

  it('sends the swipes still on the phone before restarting, or Core would hide those pieces again', async () => {
    mockDeck.status = 'seen_all';
    const steps: string[] = [];
    mockDeck.sendSwipes.mockImplementationOnce(async () => void steps.push('send'));
    mockRestart.mockImplementationOnce(async () => void steps.push('restart'));
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(steps).toEqual(['send', 'restart']);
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

describe('Discover top bar and collection', () => {
  it('gives a guest the profile icon and no JOIN NOW', async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Profile' }));
    expect(handlers.onProfile).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('JOIN NOW')).toBeNull();
    expect(handlers.onJoin).not.toHaveBeenCalled();
  });

  it("shows the coins pill at the route's count only when the build has the flag", async () => {
    const view = await open({ coinsEnabled: true, coinCount: 0 });
    expect(screen.getByLabelText('Mystery coins, 0')).toBeTruthy();
    await view.rerender(deckScreen({ coinsEnabled: false }));
    expect(screen.queryByLabelText('Mystery coins, 0')).toBeNull();
  });

  it('asks the deck for the collection picked in the top bar', async () => {
    await open();
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('WOMEN'));
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    expect(isSelected('MEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('MEN'));
  });

  it('opens the MEN collection once after sign-in when Me.gender is MEN', async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    const view = await open();
    // A guest has no gender to read.
    expect(mockViewerGender).not.toHaveBeenCalled();
    expect(isSelected('WOMEN')).toBe(true);

    // Signing up keeps the uid; Discover stayed mounted under the sign-up modal.
    mockSession = { status: 'customer', uid: 'g1' };
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(1);
    expect(isSelected('MEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('MEN'));

    // Once: going back to WOMEN sticks, and later renders do not ask again.
    await fireEvent.press(screen.getByRole('tab', { name: 'WOMEN' }));
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(1);
    expect(isSelected('WOMEN')).toBe(true);
  });

  it('opens a customer signed in at launch on their collection, and stays on WOMEN for any other gender', async () => {
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    const view = await open();
    await act(async () => undefined);
    expect(isSelected('MEN')).toBe(true);

    // Signing out, then someone else signing in: their own gender decides.
    mockSession = { status: 'leaving', uid: 'u1' };
    await view.rerender(deckScreen());
    mockSession = { status: 'guest', uid: 'g2' };
    await view.rerender(deckScreen());
    mockViewerGender.mockImplementation(() => Promise.resolve('OTHER'));
    mockSession = { status: 'customer', uid: 'u2' };
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(2);
    expect(isSelected('WOMEN')).toBe(true);
  });

  it('does not override a collection the person picked before signing up', async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockViewerGender.mockImplementation(() => Promise.resolve('WOMEN'));
    const view = await open();
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    mockSession = { status: 'customer', uid: 'g1' };
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(isSelected('MEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('MEN'));
  });

  it('does not override a collection picked while Me.gender was still on its way', async () => {
    let answer: (gender: string) => void = () => undefined;
    mockViewerGender.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await open();
    expect(mockViewerGender).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    await act(async () => answer('WOMEN'));
    expect(isSelected('MEN')).toBe(true);
  });

  it('keeps the collection when Me.gender cannot be read', async () => {
    mockViewerGender.mockImplementation(() =>
      Promise.reject(new AppError({ kind: 'network', code: 'network', message: 'offline' })),
    );
    await open();
    await act(async () => undefined);
    expect(isSelected('WOMEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('WOMEN'));
  });

  it('asks Me.gender again after a failed read, once the deck finds the network again', async () => {
    mockViewerGender.mockImplementationOnce(() => Promise.reject(offline()));
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    const view = await open();
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(1);
    expect(isSelected('WOMEN')).toBe(true);

    // Not while the deck still finds no network.
    mockDeck.offline = true;
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(1);

    mockDeck.offline = false;
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(2);
    expect(isSelected('MEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('MEN'));
  });

  it('asks Me.gender again after a failed read when the app comes back to the front', async () => {
    mockViewerGender.mockImplementationOnce(() => Promise.reject(offline()));
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    await open();
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(1);

    await backToFront();
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(2);
    expect(isSelected('MEN')).toBe(true);

    // Answered: coming back again asks nothing more.
    await backToFront();
    expect(mockViewerGender).toHaveBeenCalledTimes(2);
  });

  it('does not ask Me.gender again after a failed read once the person has picked a collection', async () => {
    mockViewerGender.mockImplementationOnce(() => Promise.reject(offline()));
    mockViewerGender.mockImplementation(() => Promise.resolve('WOMEN'));
    await open();
    await act(async () => undefined);
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    await backToFront();
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(1);
    expect(isSelected('MEN')).toBe(true);
  });

  it('opens a returning customer on the collection they last settled on, before Core is asked anything', async () => {
    remembered.set('u1', 'MEN');
    await open();
    await act(async () => undefined);
    // Never WOMEN first, not even for a moment.
    expect(genders()).not.toContain('WOMEN');
    expect(isSelected('MEN')).toBe(true);
    expect(mockViewerGender).not.toHaveBeenCalled();
  });

  it('opens on the remembered collection in the same render the customer is known, when the session starts after Discover', async () => {
    mockSession = { status: 'initializing' };
    remembered.set('u1', 'MEN');
    const view = await open();
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('WOMEN'));
    mockUseDeck.mockClear();

    mockSession = { status: 'customer', uid: 'u1' };
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(genders()).not.toContain('WOMEN');
    expect(isSelected('MEN')).toBe(true);
    expect(mockViewerGender).not.toHaveBeenCalled();
  });

  it('remembers the collection Me.gender set and the one the person picks, each for that person', async () => {
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    await open();
    await act(async () => undefined);
    expect(collectionMemory.write).toHaveBeenLastCalledWith('u1', 'MEN');
    await fireEvent.press(screen.getByRole('tab', { name: 'WOMEN' }));
    expect(collectionMemory.write).toHaveBeenLastCalledWith('u1', 'WOMEN');
  });

  it('does not remember WOMEN for someone who never settled on it, so Me.gender still decides after they sign up', async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    const view = await open();
    expect(collectionMemory.write).not.toHaveBeenCalled();

    mockSession = { status: 'customer', uid: 'g1' };
    await view.rerender(deckScreen());
    await act(async () => undefined);
    expect(isSelected('MEN')).toBe(true);
    expect(collectionMemory.write).toHaveBeenLastCalledWith('g1', 'MEN');
  });

  it("starts the next person on the phone on their own collection, not the last person's", async () => {
    remembered.set('u1', 'MEN');
    const view = await open();
    expect(isSelected('MEN')).toBe(true);

    mockSession = { status: 'leaving', uid: 'u1' };
    await view.rerender(deckScreen());
    mockSession = { status: 'guest', uid: 'g2' };
    await view.rerender(deckScreen());
    expect(isSelected('WOMEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('WOMEN'));
  });

  it('asks a deck out of focus neither for Me.gender nor to take new filters, and asks once it is in front', async () => {
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    const view = await open({ active: false });
    await act(async () => undefined);
    expect(mockViewerGender).not.toHaveBeenCalled();
    expect(mockUseDeck).toHaveBeenLastCalledWith({ gender: 'WOMEN' }, { active: false });

    await view.rerender(deckScreen({ active: true }));
    await act(async () => undefined);
    expect(mockViewerGender).toHaveBeenCalledTimes(1);
    expect(isSelected('MEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('MEN'));
  });

  it('shares the collection with every deck through the filters store', async () => {
    await open();
    await act(async () => mockFiltersStore.chooseGender('MEN'));
    expect(isSelected('MEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('MEN'));

    // All sends no gender, and neither tab is selected (decision D5).
    await act(async () => mockFiltersStore.chooseGender('ALL'));
    expect(mockUseDeck).toHaveBeenLastCalledWith({}, { active: true });
    expect(collectionMemory.write).toHaveBeenLastCalledWith('u1', 'ALL');
    expect(isSelected('WOMEN')).toBe(false);
    expect(isSelected('MEN')).toBe(false);

    // Tapping a tab goes back to that collection.
    await fireEvent.press(screen.getByRole('tab', { name: 'WOMEN' }));
    expect(isSelected('WOMEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith(...askedFor('WOMEN'));
  });

  it('opens the Mystery coins sheet from the pill while the build has coins, and Got it closes it', async () => {
    await open({ coinsEnabled: true });
    expect(screen.queryByRole('header', { name: 'Mystery coins' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Mystery coins, 0' }));
    expect(screen.getByRole('header', { name: 'Mystery coins' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Got it' }));
    expect(screen.queryByRole('header', { name: 'Mystery coins' })).toBeNull();
  });

  it('opens the same sheet for a guest', async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    await open({ coinsEnabled: true });
    await fireEvent.press(screen.getByRole('button', { name: 'Mystery coins, 0' }));
    expect(screen.getByRole('header', { name: 'Mystery coins' })).toBeTruthy();
    expect(handlers.onJoin).not.toHaveBeenCalled();
  });
});

describe('Discover filters row', () => {
  it('opens Filters at the top from the Filter button, and at its section from each pill', async () => {
    await open();
    const names = ['Filters', 'Shops', 'Price', 'Product', 'Colour'];
    for (const name of names) await fireEvent.press(screen.getByRole('button', { name }));
    expect(handlers.onOpenFilters.mock.calls).toEqual([['all'], ['brand'], ['price'], ['category'], ['color']]);
  });

  it('has no Size pill until Core has a size filter', async () => {
    await open();
    expect(screen.queryByRole('button', { name: 'Size' })).toBeNull();
  });

  it('asks the deck for the filters picked in Filters, along with the collection', async () => {
    await open();
    await applyFilters({ minPricePaise: 50_000, maxPricePaise: 300_000, categories: ['kurtas'], colors: ['BLACK'] });
    expect(mockUseDeck).toHaveBeenLastCalledWith(
      { gender: 'WOMEN', minPricePaise: 50_000, maxPricePaise: 300_000, categories: ['kurtas'], colors: ['BLACK'] },
      { active: true },
    );
  });

  it('marks the pills of the filters in use, and the Filter button while any is', async () => {
    await open();
    const selected = (name: string) =>
      screen.getByRole('button', { name }).props.accessibilityState.selected as boolean;
    expect(selected('Filters')).toBe(false);
    expect(selected('Price')).toBe(false);
    await applyFilters({ minPricePaise: 50_000, brands: ['Zara'] });
    expect(selected('Filters')).toBe(true);
    expect(selected('Price')).toBe(true);
    expect(selected('Shops')).toBe(true);
    expect(selected('Product')).toBe(false);
    expect(selected('Colour')).toBe(false);
  });

  it("opens Filters at the top from You have seen it all's Change filters", async () => {
    mockDeck.status = 'seen_all';
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Change filters' }));
    expect(handlers.onOpenFilters).toHaveBeenCalledWith('all');
    expect(mockRestart).not.toHaveBeenCalled();
  });

  it('reloads with the filters still in use after Start swiping again', async () => {
    mockDeck.status = 'seen_all';
    await open();
    await applyFilters({ categories: ['kurtas'] });
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping again' }));
    expect(mockDeck.reload).toHaveBeenCalled();
    expect(mockUseDeck).toHaveBeenLastCalledWith({ gender: 'WOMEN', categories: ['kurtas'] }, { active: true });
  });
});

describe('a collection picked in the top bar', () => {
  /** What MEN offers: no sarees, no pink, prices from ₹300 to ₹4,000, and one label. */
  const menOffers: OfferedFilters = {
    priceRange: { minPaise: 30_000, maxPaise: 400_000 },
    categories: ['kurtas', 'shirts'],
    fabrics: ['cotton', 'linen'],
    colors: ['BLACK', 'WHITE'],
    brands: ['Zara'],
    vendorIds: [],
  };
  const womenPicks: Partial<FeedFilters> = {
    categories: ['sarees', 'kurtas'],
    colors: ['PINK'],
    fabrics: ['Cotton'],
    minPricePaise: 450_000,
    brands: ['Zara'],
    vendorIds: [VENDOR_ID],
  };
  const pickMen = async () => {
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    await act(async () => undefined);
  };

  it('drops the picks the new collection does not offer once its options arrive, so they cannot empty its deck', async () => {
    mockOffered.mockImplementation(() => Promise.resolve(menOffers));
    await open();
    await applyFilters(womenPicks);

    await pickMen();

    // Asked for the new collection, with the picks to check.
    expect(mockOffered).toHaveBeenCalledTimes(1);
    expect(mockOffered.mock.calls[0]![0]).toMatchObject({ gender: 'MEN', ...womenPicks });
    expect(mockFiltersStore.getSnapshot()).toMatchObject({
      settled: true,
      filters: { ...DEFAULT_FILTERS, gender: 'MEN', categories: ['kurtas'], fabrics: ['Cotton'], brands: ['Zara'] },
    });
    expect(mockUseDeck).toHaveBeenLastCalledWith(
      { gender: 'MEN', categories: ['kurtas'], fabric: ['Cotton'], brands: ['Zara'] },
      { active: true },
    );
    const selected = (name: string) =>
      screen.getByRole('button', { name }).props.accessibilityState.selected as boolean;
    expect(selected('Colour')).toBe(false);
    expect(selected('Price')).toBe(false);
    expect(selected('Product')).toBe(true);
  });

  it('drops them too when signing up opens MEN from Me.gender, so Discover is not empty', async () => {
    mockOffered.mockImplementation(() => Promise.resolve(menOffers));
    mockSession = { status: 'guest', uid: 'g1' };
    const view = await open();
    await applyFilters(womenPicks);
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));

    mockSession = { status: 'customer', uid: 'g1' };
    await view.rerender(deckScreen());
    await act(async () => undefined);

    expect(isSelected('MEN')).toBe(true);
    expect(mockOffered).toHaveBeenCalledTimes(1);
    expect(mockUseDeck).toHaveBeenLastCalledWith(
      { gender: 'MEN', categories: ['kurtas'], fabric: ['Cotton'], brands: ['Zara'] },
      { active: true },
    );
  });

  it('switches the collection at once, before the options arrive', async () => {
    await open();
    await applyFilters({ categories: ['sarees'] });
    await pickMen();
    expect(isSelected('MEN')).toBe(true);
    expect(mockUseDeck).toHaveBeenLastCalledWith({ gender: 'MEN', categories: ['sarees'] }, { active: true });
  });

  it('asks nothing when nothing is picked beyond the collection, or the collection stays', async () => {
    await open();
    await pickMen();
    await applyFilters({ categories: ['kurtas'] });
    await pickMen();
    expect(mockOffered).not.toHaveBeenCalled();
  });

  it('leaves alone filters changed while the options were on their way', async () => {
    let answer: ((offered: OfferedFilters) => void) | undefined;
    mockOffered.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    await open();
    await applyFilters({ categories: ['sarees'] });
    await pickMen();

    // Filters' Show results meanwhile: Filters has checked its picks against MEN itself.
    await applyFilters({ categories: ['sarees', 'shirts'] });
    await act(async () => answer?.(menOffers));

    expect(mockFiltersStore.getSnapshot().filters.categories).toEqual(['sarees', 'shirts']);
  });

  it('keeps the picks as they are when the options cannot be read', async () => {
    mockOffered.mockImplementation(() => Promise.reject(offline()));
    await open();
    await applyFilters({ categories: ['sarees'] });
    await pickMen();
    expect(mockFiltersStore.getSnapshot().filters).toMatchObject({ gender: 'MEN', categories: ['sarees'] });
  });

  it("does the same in a store's deck, brand picks included, since Discover applies them", async () => {
    mockOffered.mockImplementation(() => Promise.resolve(menOffers));
    await open({ store: localStore });
    await applyFilters(womenPicks);

    await pickMen();

    expect(handlers.onCollectionPicked).toHaveBeenCalledTimes(1);
    expect(mockFiltersStore.getSnapshot().filters).toMatchObject({ brands: ['Zara'], vendorIds: [] });
  });
});

describe("a store's deck (S-39)", () => {
  it("asks for that local store only, with the person's other filters but not their brand picks", async () => {
    await open({ store: localStore });
    await applyFilters({ brands: ['H&M'], vendorIds: ['1c2d3e4f-0000-4000-8000-000000000000'], colors: ['BLACK'] });
    expect(mockUseDeck).toHaveBeenLastCalledWith(
      { gender: 'WOMEN', colors: ['BLACK'], vendorIds: [VENDOR_ID] },
      { active: true },
    );
  });

  it("asks for that label only, and never for the person's brand picks", async () => {
    await open({ store: labelStore });
    await applyFilters({ brands: ['H&M'], maxPricePaise: 200_000 });
    expect(mockUseDeck).toHaveBeenLastCalledWith(
      { gender: 'WOMEN', maxPricePaise: 200_000, brands: ['Zara'] },
      { active: true },
    );
  });

  it("puts the store's name, in capitals, where the logo is, as the screen's header", async () => {
    await open({ store: localStore });
    expect(screen.getByRole('header', { name: 'Bombay Closet' })).toBeTruthy();
    expect(screen.getByText('BOMBAY CLOSET')).toBeTruthy();
    expect(screen.queryByLabelText('Shazlo')).toBeNull();
  });

  it('shows the logo for a store opened without a name', async () => {
    await open({ store: { ...localStore, name: '' } });
    expect(screen.getByLabelText('Shazlo')).toBeTruthy();
  });

  it('has no Brand pill, and does not count brand picks as filters in use', async () => {
    await open({ store: localStore });
    await applyFilters({ brands: ['H&M'] });
    expect(screen.queryByRole('button', { name: 'Shops' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Filters' }).props.accessibilityState.selected).toBe(false);
    for (const name of ['Price', 'Product', 'Colour']) expect(screen.getByRole('button', { name })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Filters' }));
    expect(handlers.onOpenFilters).toHaveBeenCalledWith('all');
  });

  it('switches the shared collection to MEN and leads back to Discover', async () => {
    await open({ store: labelStore });
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    expect(mockFiltersStore.getSnapshot().filters.gender).toBe('MEN');
    expect(handlers.onCollectionPicked).toHaveBeenCalledTimes(1);
    expect(mockUseDeck).toHaveBeenLastCalledWith({ gender: 'MEN', brands: ['Zara'] }, { active: true });
  });

  it('on Discover, picking a collection stays on Discover', async () => {
    await open();
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    expect(handlers.onCollectionPicked).not.toHaveBeenCalled();
  });

  it("leaves Me.gender to Discover's deck", async () => {
    mockViewerGender.mockImplementation(() => Promise.resolve('MEN'));
    await open({ store: localStore });
    await act(async () => undefined);
    expect(mockViewerGender).not.toHaveBeenCalled();
    expect(isSelected('WOMEN')).toBe(true);
  });

  it('swipes, opens Join Shazlo for a guest, and opens the coins sheet as Discover does', async () => {
    mockSession = { status: 'guest', uid: 'g1' };
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open({ store: localStore, coinsEnabled: true });
    await act$('like');
    expect(mockDeck.swipe).toHaveBeenCalledWith('LIKE');
    await act$('save');
    expect(handlers.onJoin).toHaveBeenCalled();
    await fireEvent.press(screen.getByRole('button', { name: 'Mystery coins, 0' }));
    expect(screen.getByRole('header', { name: 'Mystery coins' })).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Got it' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Profile' }));
    expect(handlers.onProfile).toHaveBeenCalledTimes(1);
  });
});

describe('the deck in each theme (S-10, S-14, S-19, S-39)', () => {
  const HIDDEN = { includeHiddenElements: true };
  const OFFLINE = 'You are offline. Keep swiping: we save your swipes and send them when you are back.';
  const NOTICE = 'Your swipes are still being saved. Try again in a moment.';
  const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);

  const wash = () => {
    // The screen's first gradient is its wash; the card's photo shades come after it.
    const [gradient] = screen.container.queryAll((node) => node.type === 'ViewManagerAdapter_ExpoLinearGradient');
    if (!gradient) throw new Error('no wash');
    return gradient.props.colors as unknown;
  };
  const offlineIcon = () =>
    within(screen.getByTestId('offline-banner')).getByText(glyph(MaterialCommunityIcons.glyphMap['wifi-off']), HIDDEN);
  const cardIcons = () => ({
    share: styleOf(
      within(screen.getByRole('button', { name: 'Share' })).getByText(glyph(Ionicons.glyphMap['arrow-redo']), HIDDEN),
    ).color,
    info: styleOf(
      within(screen.getByRole('button', { name: 'Flip card for details' })).getByText(
        glyph(Ionicons.glyphMap['information-circle-outline']),
        HIDDEN,
      ),
    ).color,
  });

  /** One card, offline, with the toast up: every part of S-10 and S-19 at once. */
  async function offlineWithToast(scheme: ColorScheme) {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    mockDeck.offline = true;
    mockDeck.swipe.mockReturnValue('full');
    const result = await renderInScheme(deckScreen({ coinsEnabled: true }), scheme);
    await act$('like');
    expect(screen.getByText(NOTICE)).toBeTruthy();
    return result;
  }

  it('draws dark: the flat ink wash, the #241D19 banner with no border, the paper toast text', async () => {
    const result = await offlineWithToast('dark');
    expect(wash()).toEqual(['#0E0B09', '#0E0B09'].map((colour) => processColor(colour)));
    expect(screen.getByTestId('offline-banner')).toHaveStyle({ backgroundColor: '#241D19', borderWidth: 0 });
    expect(screen.getByText(OFFLINE)).toHaveStyle({ color: '#FFFCE3' });
    expect(offlineIcon()).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByTestId('deck-notice')).toHaveStyle({ backgroundColor: 'rgba(58, 48, 42, 0.96)' });
    expect(screen.getByText(NOTICE)).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByTestId('coins-pill')).toHaveStyle({ backgroundColor: '#241D19', borderColor: '#3A302A' });
    expect(screen.getByText('WOMEN')).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('keeps light: the lilac wash, the navy banner with no border, the ink toast with white text', async () => {
    await offlineWithToast('light');
    expect(wash()).toEqual(['#5F5770', '#9C94AC', '#D8D3E0', '#F4F2F7', '#FFFFFF'].map((c) => processColor(c)));
    expect(screen.getByTestId('offline-banner')).toHaveStyle({
      backgroundColor: '#143A5E',
      borderWidth: 0,
      paddingVertical: 8,
      paddingLeft: 14,
      paddingRight: 16,
    });
    expect(screen.getByText(OFFLINE)).toHaveStyle({ color: '#FFFFFF' });
    expect(screen.getByTestId('deck-notice')).toHaveStyle({ backgroundColor: 'rgba(17, 17, 17, 0.86)' });
    expect(screen.getByText(NOTICE)).toHaveStyle({ color: '#FFFFFF' });
  });

  it('turns the wash blue on MEN, as the legacy deck did, and lilac again on WOMEN', async () => {
    await offlineWithToast('light');
    await fireEvent.press(screen.getByRole('tab', { name: 'MEN' }));
    expect(wash()).toEqual(['#536374', '#90A0AF', '#D1DAE2', '#F1F5F8', '#FFFFFF'].map((c) => processColor(c)));
    await fireEvent.press(screen.getByRole('tab', { name: 'WOMEN' }));
    expect(wash()).toEqual(['#5F5770', '#9C94AC', '#D8D3E0', '#F4F2F7', '#FFFFFF'].map((c) => processColor(c)));
  });

  it("keeps the card front's share and info icons #111111 in both themes", async () => {
    const light = await offlineWithToast('light');
    const inLight = cardIcons();
    await light.unmount();
    await offlineWithToast('dark');
    expect(cardIcons()).toEqual(inLight);
    expect(inLight).toEqual({ share: '#111111', info: '#111111' });
  });

  it('changes every colour around the card between the themes', async () => {
    const light = await offlineWithToast('light');
    const lightTree = light.toJSON() as HostTree;
    await light.unmount();
    const dark = await offlineWithToast('dark');
    // The card front is the kit's (ProductCardFront), which keeps its photo, overlays and icons in
    // both themes; its own dark values are tested with it.
    expect(diffColours(lightTree, dark.toJSON() as HostTree, { allow: { testIDs: ['deck-top-card'] } })).toEqual([]);
  });

  it("draws a store's deck in dark: the flat ink wash, the name in paper, the waiting card #1A1512", async () => {
    const storeDeck = deckScreen({ store: localStore });
    const result = await renderInScheme(storeDeck, 'dark');
    expect(wash()).toEqual(['#0E0B09', '#0E0B09'].map((colour) => processColor(colour)));
    expect(screen.getByRole('header', { name: 'Bombay Closet' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByTestId('deck-skeleton')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();
    const light = await renderInScheme(storeDeck, 'light');
    const lightTree = light.toJSON() as HostTree;
    await light.unmount();
    const dark = await renderInScheme(storeDeck, 'dark');
    expect(diffColours(lightTree, dark.toJSON() as HostTree)).toEqual([]);
  });

  it('draws You have seen it all on the flat ink wash in dark', async () => {
    Object.assign(mockDeck, { cards: [], status: 'seen_all', offline: false });
    const result = await renderInScheme(deckScreen(), 'dark');
    expect(wash()).toEqual(['#0E0B09', '#0E0B09'].map((colour) => processColor(colour)));
    expect(screen.getByRole('header', { name: 'You have seen it all' })).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });
});
