import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { AppError } from '../../../infrastructure/graphql/errors';
import { initI18n } from '../../../lib/i18n';
import type { DeckCard, DeckStatus } from '../domain/deck';
import type { CardProduct } from '../domain/cardDetails';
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

jest.mock('../hooks/useDeck', () => ({ useDeck: () => mockDeck }));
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
    ...overrides,
  };
}

const cardOf = (p: CardProduct, position = 0): DeckCard<CardProduct> => ({ product: p, slateId: 's1', position });

const handlers = {
  onProfile: jest.fn(),
  onJoin: jest.fn(),
  onDetails: jest.fn(),
  onAddToBag: jest.fn(() => Promise.resolve()),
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

beforeEach(() => {
  jest.clearAllMocks();
  mockSession = { status: 'customer', uid: 'u1' };
  Object.assign(mockDeck, { cards: [], status: 'loading', full: false, offline: false });
  mockDeck.swipe.mockReturnValue('swiped');
  mockDeck.hold.mockReturnValue(mockHeld);
});

describe('Discover deck', () => {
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

  it('likes and passes through the same path as a finger', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await act$('like');
    await act$('pass');
    expect(mockDeck.swipe.mock.calls).toEqual([['LIKE'], ['DISLIKE']]);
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

  it('lets the card leave before the bag answers, and records CART only once it is in the bag', async () => {
    let answer: () => void = () => undefined;
    handlers.onAddToBag.mockReturnValueOnce(new Promise<void>((resolve) => (answer = resolve)));
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Select S')[0]!);
    expect(screen.getAllByText('Size S picked · swipe up to add to bag').length).toBeGreaterThan(0);
    await act$('addToBag');
    expect(mockDeck.hold).toHaveBeenCalledWith('CART');
    expect(handlers.onAddToBag).toHaveBeenCalledWith('a-s');
    expect(mockHeld.commit).not.toHaveBeenCalled();
    await act(async () => answer());
    expect(mockHeld.commit).toHaveBeenCalled();
    expect(mockHeld.restore).not.toHaveBeenCalled();
    expect(mockDeck.swipe).not.toHaveBeenCalled();
    expect(screen.getByText('Added to your bag')).toBeTruthy();
  });

  it('brings the card back and says why when the bag refuses', async () => {
    handlers.onAddToBag.mockRejectedValueOnce(new AppError({ kind: 'core', code: 'stock_unavailable', message: 'x' }));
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

  it('opens the details of the top card', async () => {
    mockDeck.cards = [cardOf(product('a'))];
    mockDeck.status = 'ready';
    await open();
    await fireEvent.press(screen.getAllByLabelText('Flip card for details').at(-1)!);
    expect(handlers.onDetails).toHaveBeenCalledWith('a');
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
