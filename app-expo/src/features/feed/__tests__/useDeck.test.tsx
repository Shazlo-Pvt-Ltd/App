import { act, render } from '@testing-library/react-native';
import { createContext, type ReactNode } from 'react';

import { deckSwipes } from '../deck/deckSwipes';
import type { FeedInputValue } from '../domain/filters';
import { useDeck } from '../hooks/useDeck';

/** A deck the hook builds: records every filter, focus and reload it is given. */
function fakeController() {
  return {
    setFilter: jest.fn((_filter: unknown) => undefined),
    setActive: jest.fn((_active: boolean) => undefined),
    start: jest.fn(() => () => undefined),
    subscribe: jest.fn(() => () => undefined),
    getSnapshot: jest.fn(() => mockSnapshot),
    swipe: jest.fn(),
    hold: jest.fn(),
    retry: jest.fn(),
    reload: jest.fn(),
  };
}
type FakeController = ReturnType<typeof fakeController>;

const mockSnapshot = { cards: [], status: 'loading', full: false, offline: false };
/** Every deck created, in order, with the input and focus it was created with. */
const mockCreate = jest.fn((_deps: unknown, _initial: unknown, _active: unknown): FakeController => fakeController());
/** The client of the screen a deck is on: a new one, as a new identity brings, gives a new deck. */
const mockClientContext = createContext<object>({});

jest.mock('../deck/deckController', () => ({
  createDeckController: (deps: unknown, initial: unknown, active: unknown) => mockCreate(deps, initial, active),
}));
jest.mock('../swipe-events/SwipeQueueContext', () => {
  const queue = {};
  return { useSwipeQueue: () => queue };
});
jest.mock('@apollo/client/react', () => ({
  useApolloClient: () => jest.requireActual<typeof import('react')>('react').use(mockClientContext),
}));

type DeckApi = ReturnType<typeof useDeck>;

function Deck({
  input,
  active,
  onDeck,
}: {
  input: FeedInputValue;
  active?: boolean;
  onDeck?: (deck: DeckApi) => void;
}) {
  const deck = useDeck(input, active === undefined ? {} : { active });
  onDeck?.(deck);
  return null;
}

/** The deck created n-th (0 first). */
const controller = (index = 0): FakeController => mockCreate.mock.results[index]!.value as FakeController;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('useDeck', () => {
  it('creates the deck once, with the input of the first render', async () => {
    const first: FeedInputValue = { gender: 'MEN' };
    const view = await render(<Deck input={first} />);
    await view.rerender(<Deck input={{ gender: 'WOMEN' }} />);

    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0]![1]).toBe(first);
    expect(controller().start).toHaveBeenCalledTimes(1);
  });

  it("tells Discover's deck and a store's about each other's swipes: both share one signal", async () => {
    await render(
      <>
        <Deck input={{ gender: 'WOMEN' }} active={false} />
        <Deck input={{ gender: 'WOMEN', brands: ['Zara'] }} />
      </>,
    );
    const [discover, store] = mockCreate.mock.calls.map(([deps]) => (deps as { swipes: unknown }).swipes);
    expect(mockCreate).toHaveBeenCalledTimes(2);
    expect(discover).toBe(deckSwipes);
    expect(store).toBe(deckSwipes);
  });

  it('keeps the deck when a render brings an equal input in a new object', async () => {
    const view = await render(<Deck input={{ gender: 'WOMEN', categories: ['tops', 'kurtas'] }} />);
    const calls = controller().setFilter.mock.calls.length;

    await view.rerender(<Deck input={{ categories: ['kurtas', 'tops'], gender: 'WOMEN', brands: [] }} />);
    await view.rerender(<Deck input={{ gender: 'WOMEN', categories: ['tops', 'kurtas'], minPricePaise: null }} />);

    expect(controller().setFilter).toHaveBeenCalledTimes(calls);
  });

  it('gives the deck a changed price once, as the new input', async () => {
    const view = await render(<Deck input={{ gender: 'WOMEN' }} />);
    controller().setFilter.mockClear();

    const priced: FeedInputValue = { gender: 'WOMEN', minPricePaise: 50_000 };
    await view.rerender(<Deck input={priced} />);
    await view.rerender(<Deck input={{ gender: 'WOMEN', minPricePaise: 50_000 }} />);

    expect(controller().setFilter).toHaveBeenCalledTimes(1);
    expect(controller().setFilter).toHaveBeenCalledWith(priced);
  });

  it('leaves a deck out of focus as it is, and gives it the latest input once when it is in front again', async () => {
    const view = await render(<Deck input={{ gender: 'WOMEN' }} active={false} />);
    expect(controller().setFilter).not.toHaveBeenCalled();

    await view.rerender(<Deck input={{ gender: 'MEN' }} active={false} />);
    const latest: FeedInputValue = { gender: 'MEN', colors: ['BLUE'] };
    await view.rerender(<Deck input={latest} active={false} />);
    expect(controller().setFilter).not.toHaveBeenCalled();

    await view.rerender(<Deck input={{ gender: 'MEN', colors: ['BLUE'] }} active />);
    expect(controller().setFilter).toHaveBeenCalledTimes(1);
    expect(controller().setFilter).toHaveBeenCalledWith(latest);

    await view.rerender(<Deck input={{ colors: ['BLUE'], gender: 'MEN' }} active />);
    expect(controller().setFilter).toHaveBeenCalledTimes(1);
  });

  it('keeps the deck when the input changes and comes back to the same meaning while it is out of focus', async () => {
    // Discover on WOMEN; a store's deck sets Men, then Women again, in its Filters.
    const view = await render(<Deck input={{ gender: 'WOMEN' }} active />);
    await view.rerender(<Deck input={{ gender: 'WOMEN' }} active={false} />);
    await view.rerender(<Deck input={{ gender: 'MEN' }} active={false} />);
    await view.rerender(<Deck input={{ gender: 'WOMEN' }} active={false} />);

    await view.rerender(<Deck input={{ gender: 'WOMEN' }} active />);

    // It is never told of an input other than the very one it holds, so it neither drops nor reloads.
    const held = mockCreate.mock.calls[0]![1];
    expect(controller().setFilter.mock.calls.filter(([filter]) => filter !== held)).toEqual([]);
    expect(controller().reload).not.toHaveBeenCalled();
  });

  it('creates the deck with its focus, and tells it each time the focus changes', async () => {
    const view = await render(<Deck input={{ gender: 'WOMEN' }} active={false} />);
    expect(mockCreate.mock.calls[0]![2]).toBe(false);

    await view.rerender(<Deck input={{ gender: 'MEN' }} active />);
    // The new input reaches the deck before it is told it is in front, so it loads once, with it.
    const { setFilter, setActive } = controller();
    expect(setFilter).toHaveBeenCalledTimes(1);
    expect(setActive).toHaveBeenLastCalledWith(true);
    expect(setFilter.mock.invocationCallOrder[0]!).toBeLessThan(setActive.mock.invocationCallOrder.at(-1)!);

    await view.rerender(<Deck input={{ gender: 'MEN' }} active={false} />);
    expect(setActive).toHaveBeenLastCalledWith(false);
  });

  it('creates a deck in front as in front', async () => {
    await render(<Deck input={{ gender: 'WOMEN' }} />);
    expect(mockCreate.mock.calls[0]![2]).toBe(true);
  });

  describe('after Start swiping again', () => {
    /** Discover and a store's deck, each with a deck of its own, as the app has them. */
    async function twoDecks(discoverActive: boolean) {
      let store: DeckApi | undefined;
      let clients = { discover: {}, store: {} };
      const draw = (discoverIsActive: boolean, signedIn = clients) => {
        clients = signedIn;
        return (
          <>
            <Screen client={clients.discover}>
              <Deck input={{ gender: 'WOMEN' }} active={discoverIsActive} />
            </Screen>
            <Screen client={clients.store}>
              <Deck
                input={{ gender: 'WOMEN', vendorIds: ['v1'] }}
                active={!discoverIsActive}
                onDeck={(deck) => (store = deck)}
              />
            </Screen>
          </>
        );
      };
      const view = await render(draw(discoverActive));
      return { view, draw, restartFromStore: () => act(async () => store!.reload()) };
    }

    it('starts the deck that asked over at once, and the other once it is in front, each once', async () => {
      const { view, draw, restartFromStore } = await twoDecks(false);
      const [discover, store] = [controller(0), controller(1)];

      await restartFromStore();
      expect(store.reload).toHaveBeenCalledTimes(1);
      // Out of focus: nothing yet.
      expect(discover.reload).not.toHaveBeenCalled();

      await view.rerender(draw(true));
      expect(discover.reload).toHaveBeenCalledTimes(1);
      expect(discover.reload.mock.invocationCallOrder[0]!).toBeLessThan(
        discover.setActive.mock.invocationCallOrder.at(-1)!,
      );

      // Neither starts over again: not on coming back into focus, nor on another render.
      await view.rerender(draw(false));
      await view.rerender(draw(true));
      expect(store.reload).toHaveBeenCalledTimes(1);
      expect(discover.reload).toHaveBeenCalledTimes(1);
    });

    it('gives a deck created after the restart nothing to start over', async () => {
      const { view, draw, restartFromStore } = await twoDecks(false);
      await restartFromStore();

      // Someone else signs in: new clients, new decks.
      await view.rerender(draw(true, { discover: {}, store: {} }));
      const [discover, store] = [controller(2), controller(3)];
      expect(discover.reload).not.toHaveBeenCalled();
      expect(store.reload).not.toHaveBeenCalled();
    });
  });
});

/** One screen of the app, with its own client. */
function Screen({ client, children }: { client: object; children: ReactNode }) {
  return <mockClientContext.Provider value={client}>{children}</mockClientContext.Provider>;
}
