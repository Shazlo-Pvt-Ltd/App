import { AppError } from '../../../infrastructure/graphql/errors';
import { createDeckController, type DeckController } from '../deck/deckController';
import { createDeckSwipes, type DeckSwipes } from '../deck/deckSwipes';
import { EXTRA_FEED_CALLS_MAX, REFILL_BELOW_CARDS, slateFilter, type Slate } from '../domain/deck';
import type { Capacity, SwipeEvent } from '../swipe-events/domain/queue';
import type { SwipeQueue } from '../swipe-events/SwipeQueueContext';

interface Product {
  id: string;
}
type Gender = 'WOMEN' | 'MEN';

/** An in-memory queue the test controls. */
function fakeQueue() {
  const listeners = new Set<() => void>();
  const state = {
    ready: true,
    capacity: 'ok' as Capacity,
    refuse: null as 'full' | 'unavailable' | null,
    recorded: [] as SwipeEvent[],
    /** Swipes waiting for Core's answer. */
    swiped: new Set<string>(),
    /** When Core answered a swipe, by product. */
    answered: new Map<string, number>(),
  };
  const queue: SwipeQueue = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    isReady: () => state.ready,
    record: (event) => {
      if (!state.ready) return 'unavailable';
      if (state.refuse) return state.refuse;
      state.recorded.push(event);
      state.swiped.add(event.productId);
      return 'queued';
    },
    swipedProductIds: (answeredSince) =>
      new Set([...state.swiped, ...[...state.answered].filter(([, at]) => at >= answeredSince).map(([id]) => id)]),
    capacity: () => state.capacity,
    flush: jest.fn(async () => undefined),
    likeProgress: () => ({ saving: 0, notKept: 0 }),
    subscribeRounds: () => () => undefined,
  };
  const notify = () => listeners.forEach((listener) => listener());
  return { queue, state, notify };
}

const products = (...ids: string[]): Product[] => ids.map((id) => ({ id }));
const slate = (id: string, ...ids: string[]): Slate<Product> => ({ slateId: id, products: products(...ids) });
const flush = () => new Promise((resolve) => setImmediate(resolve));

let now: number;
let fetches: Gender[];
let answers: (() => Promise<Slate<Product>>)[];
let q: ReturnType<typeof fakeQueue>;
let swipes: DeckSwipes;
let deck: DeckController<Product, Gender>;
let stop: () => void;

function build(gender: Gender = 'WOMEN', active = true) {
  let id = 0;
  deck = createDeckController<Product, Gender>(
    {
      fetchSlate: (chosen) => {
        fetches.push(chosen);
        const answer = answers.shift();
        return answer ? answer() : Promise.resolve(slate('empty'));
      },
      queue: q.queue,
      swipes,
      now: () => now,
      newId: () => `event-${(id += 1)}`,
      log: { warn: jest.fn() },
    },
    gender,
    active,
  );
  stop = deck.start();
}

const ids = () => deck.getSnapshot().cards.map((card) => card.product.id);

beforeEach(() => {
  now = 10_000;
  fetches = [];
  answers = [];
  q = fakeQueue();
  swipes = createDeckSwipes();
});

afterEach(() => stop?.());

describe('slateFilter', () => {
  it('drops products swiped, already in the deck, seen this session, or repeated', () => {
    const cards = slateFilter(slate('s', 'a', 'b', 'c', 'd', 'd', 'e'), {
      swiped: new Set(['a']),
      inDeck: new Set(['b']),
      seen: new Set(['c']),
    });
    expect(cards).toEqual([
      { product: { id: 'd' }, slateId: 's', position: 3 },
      { product: { id: 'e' }, slateId: 's', position: 5 },
    ]);
  });
});

describe('a piece held by two decks (Discover and a store)', () => {
  let discover: DeckController<Product, Gender>;
  let store: DeckController<Product, Gender>;
  let stopBoth: () => void;

  beforeEach(async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd', 'e'));
    build();
    [discover, stopBoth] = [deck, stop];
    await flush();
    answers.push(async () => slate('s2', 'b', 'a', 'x', 'y', 'z'));
    build();
    store = deck;
    const stopStore = stop;
    const stopDiscover = stopBoth;
    stopBoth = () => {
      stopDiscover();
      stopStore();
    };
    await flush();
    discover.setActive(false);
  });
  afterEach(() => stopBoth());

  const idsOf = (of: DeckController<Product, Gender>) => of.getSnapshot().cards.map((card) => card.product.id);

  it('leaves Discover once liked in the store, so passing there cannot take the like back', () => {
    expect(store.swipe('LIKE')).toBe('swiped');
    expect(idsOf(discover)).toEqual(['a', 'c', 'd', 'e']);
    discover.setActive(true);
    discover.swipe('DISLIKE');
    discover.swipe('DISLIKE');
    expect(q.state.recorded.map((event) => [event.productId, event.action])).toEqual([
      ['b', 'LIKE'],
      ['a', 'DISLIKE'],
      ['c', 'DISLIKE'],
    ]);
  });

  it('takes the top card too, and times the next one from then', () => {
    store.swipe('LIKE');
    now += 5_000;
    store.swipe('LIKE'); // 'a', on top in Discover
    expect(idsOf(discover)).toEqual(['c', 'd', 'e']);
    now += 700;
    discover.swipe('LIKE');
    expect(q.state.recorded.at(-1)).toMatchObject({ productId: 'c', dwellMs: 700 });
  });

  it('leaves the other deck when a held add to bag goes through, not while it is held', () => {
    const held = store.hold('CART');
    if (typeof held === 'string') throw new Error(held);
    expect(idsOf(discover)).toContain('b');
    held.commit();
    expect(idsOf(discover)).not.toContain('b');
  });

  it('does not bring a held card back once the other deck swiped the piece', () => {
    const held = store.hold('SAVE');
    if (typeof held === 'string') throw new Error(held);
    discover.swipe('LIKE'); // 'a'
    discover.swipe('LIKE'); // 'b', held in the store
    held.restore();
    expect(idsOf(store)).toEqual(['x', 'y', 'z']);
  });

  it('keeps the card when the queue refused the swipe', () => {
    q.state.refuse = 'full';
    expect(store.swipe('LIKE')).toBe('full');
    expect(idsOf(discover)).toContain('b');
  });
});

describe('deck controller', () => {
  it('loads a slate for the chosen collection and shows it', async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd', 'e'));
    build('MEN');
    expect(deck.getSnapshot().status).toBe('loading');
    await flush();
    expect(fetches).toEqual(['MEN']);
    expect(ids()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(deck.getSnapshot().status).toBe('ready');
  });

  it("never shows a product still waiting in this phone's queue", async () => {
    q.state.swiped.add('b');
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd', 'e'));
    build();
    await flush();
    expect(ids()).toEqual(['a', 'c', 'd', 'e']);
  });

  it('queues the swipe with its slate, position and time on screen, then shows the next card', async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd', 'e'));
    build();
    await flush();
    now += 2_500;
    expect(deck.swipe('LIKE')).toBe('swiped');
    expect(q.state.recorded[0]).toMatchObject({
      clientEventId: 'event-1',
      productId: 'a',
      action: 'LIKE',
      slateId: 's1',
      position: 0,
      dwellMs: 2_500,
    });
    expect(ids()[0]).toBe('b');
    now += 700;
    deck.swipe('DISLIKE');
    expect(q.state.recorded[1]).toMatchObject({ productId: 'b', position: 1, dwellMs: 700 });
  });

  it('keeps the card when the queue is full, and says so', async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    build();
    await flush();
    q.state.refuse = 'full';
    expect(deck.swipe('LIKE')).toBe('full');
    expect(ids()[0]).toBe('a');
  });

  describe('a held swipe (add to bag)', () => {
    function heldOf(result: ReturnType<DeckController<Product, Gender>['hold']>) {
      if (typeof result === 'string') throw new Error(`not held: ${result}`);
      return result;
    }

    it('takes the card off at once and queues nothing until it is committed', async () => {
      answers.push(async () => slate('s1', 'a', 'b', 'c', 'd', 'e'));
      build();
      await flush();
      now += 1_800;
      const held = heldOf(deck.hold('CART'));
      expect(ids()[0]).toBe('b');
      expect(q.state.recorded).toEqual([]);
      now += 4_000; // Core answers later; the dwell stays what it was when the card left
      expect(held.commit()).toBe('swiped');
      expect(q.state.recorded).toEqual([
        expect.objectContaining({ productId: 'a', action: 'CART', slateId: 's1', position: 0, dwellMs: 1_800 }),
      ]);
      expect(held.commit()).toBe('unavailable');
      expect(q.state.recorded).toHaveLength(1);
    });

    it('puts the card back on top when restored, and queues nothing', async () => {
      answers.push(async () => slate('s1', 'a', 'b', 'c', 'd', 'e'));
      build();
      await flush();
      const held = heldOf(deck.hold('CART'));
      deck.swipe('DISLIKE');
      held.restore();
      expect(ids()).toEqual(['a', 'c', 'd', 'e']);
      expect(q.state.recorded.map((event) => event.productId)).toEqual(['b']);
      held.restore();
      expect(ids()).toEqual(['a', 'c', 'd', 'e']);
    });

    it('does not load the held card again from a refill while the bag is asked', async () => {
      answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
      answers.push(async () => slate('s2', 'a', 'e', 'f', 'g'));
      build();
      await flush();
      deck.hold('CART');
      await flush();
      expect(ids()).toEqual(['b', 'c', 'd', 'e', 'f', 'g']);
    });

    it('refuses before the card leaves when the queue is full or closed', async () => {
      answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
      build();
      await flush();
      q.state.capacity = 'full';
      expect(deck.hold('CART')).toBe('full');
      q.state.capacity = 'ok';
      q.state.ready = false;
      expect(deck.hold('CART')).toBe('unavailable');
    });

    it('neither restores nor queues after the deck was dropped or stopped', async () => {
      answers.push(async () => slate('s1', 'a', 'b', 'c', 'd', 'e'));
      answers.push(async () => slate('s2', 'm1', 'm2', 'm3', 'm4', 'm5'));
      build();
      await flush();
      const restored = heldOf(deck.hold('CART'));
      deck.setFilter('MEN');
      await flush();
      restored.restore();
      expect(ids()).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
      const committed = heldOf(deck.hold('CART'));
      stop();
      expect(committed.commit()).toBe('unavailable');
      expect(q.state.recorded).toEqual([]);
    });
  });

  it('hides pieces whose swipes Core answered while the cards were on their way, since it may have picked them first', async () => {
    // Reopened after swiping offline: two swipes wait, and the deck asks for cards at 10_000.
    q.state.swiped.add('a');
    q.state.swiped.add('b');
    let deliver: (value: Slate<Product>) => void = () => undefined;
    answers.push(() => new Promise((resolve) => (deliver = resolve)));
    build();
    // Core records them before the cards arrive; the phone no longer counts them as waiting.
    q.state.swiped.clear();
    q.state.answered.set('a', now + 50);
    q.state.answered.set('b', now + 60);
    now += 100;
    deliver(slate('s1', 'a', 'b', 'c', 'd', 'e'));
    await flush();
    expect(ids()).toEqual(['c', 'd', 'e']);
  });

  it('still shows pieces answered before the cards were asked for, so Start swiping again brings them back', async () => {
    q.state.answered.set('a', now - 1);
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    build();
    await flush();
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('refills when fewer than four cards are left', async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    answers.push(async () => slate('s2', 'e', 'f', 'g', 'h'));
    build();
    await flush();
    deck.swipe('LIKE');
    await flush();
    expect(fetches).toHaveLength(2);
    expect(ids()).toEqual(['b', 'c', 'd', 'e', 'f', 'g', 'h']);
    expect(ids().length).toBeGreaterThanOrEqual(REFILL_BELOW_CARDS);
  });

  it('asks again at most twice when filtering leaves too few cards, then shows what it has', async () => {
    q.state.swiped = new Set(['x', 'y']);
    for (let i = 0; i <= EXTRA_FEED_CALLS_MAX + 1; i += 1) answers.push(async () => slate(`s${i}`, 'x', 'y'));
    answers[1] = async () => slate('s1', 'x', 'a');
    build();
    await flush();
    expect(fetches).toHaveLength(1 + EXTRA_FEED_CALLS_MAX);
    expect(ids()).toEqual(['a']);
  });

  it('says it has seen everything when Core has nothing new', async () => {
    answers.push(async () => slate('s1'));
    build();
    await flush();
    expect(fetches).toHaveLength(1);
    expect(deck.getSnapshot().status).toBe('seen_all');
  });

  it('tells offline apart from other failures, and tries again on retry', async () => {
    answers.push(() => Promise.reject(new AppError({ kind: 'network', code: 'network', message: 'offline' })));
    answers.push(() => Promise.reject(new AppError({ kind: 'core', code: 'rate_limited', message: 'slow' })));
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    build();
    await flush();
    expect(deck.getSnapshot().status).toBe('offline');
    deck.retry();
    await flush();
    expect(deck.getSnapshot().status).toBe('error');
    deck.retry();
    await flush();
    expect(deck.getSnapshot().status).toBe('ready');
  });

  it('does not load while too many swipes wait to be sent, and resumes when they go out', async () => {
    q.state.capacity = 'paused';
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    build();
    await flush();
    expect(fetches).toEqual([]);
    expect(deck.getSnapshot().status).toBe('saving');
    q.state.capacity = 'ok';
    q.notify();
    await flush();
    expect(deck.getSnapshot().status).toBe('ready');
  });

  it('drops the deck and loads the other collection when the filter changes (here WOMEN / MEN), ignoring the old answer', async () => {
    let late: ((value: Slate<Product>) => void) | undefined;
    answers.push(() => new Promise((resolve) => (late = resolve)));
    answers.push(async () => slate('men', 'm1', 'm2', 'm3', 'm4'));
    build('WOMEN');
    deck.setFilter('MEN');
    late?.(slate('women', 'w1', 'w2', 'w3', 'w4'));
    await flush();
    expect(fetches).toEqual(['WOMEN', 'MEN']);
    expect(ids()).toEqual(['m1', 'm2', 'm3', 'm4']);
  });

  it('keeps the deck when the same filter is set again', async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    build('WOMEN');
    await flush();
    deck.setFilter('WOMEN');
    await flush();
    expect(fetches).toEqual(['WOMEN']);
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  it("drops the deck when the identity changes, so one person's cards never show to the next", async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    answers.push(async () => slate('s2', 'z1', 'z2', 'z3', 'z4'));
    build();
    await flush();
    q.state.ready = false;
    q.notify();
    expect(ids()).toEqual([]);
    expect(deck.swipe('LIKE')).toBe('empty');
    q.state.ready = true;
    q.notify();
    await flush();
    expect(ids()).toEqual(['z1', 'z2', 'z3', 'z4']);
  });

  it('keeps the cards it has when a refill finds no network, and says it is offline until one loads', async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    answers.push(() => Promise.reject(new AppError({ kind: 'network', code: 'network', message: 'offline' })));
    answers.push(async () => slate('s2', 'e', 'f', 'g', 'h'));
    build();
    await flush();
    deck.swipe('LIKE');
    await flush();
    expect(ids()).toEqual(['b', 'c', 'd']);
    expect(deck.getSnapshot()).toMatchObject({ status: 'ready', offline: true });
    deck.swipe('LIKE');
    await flush();
    expect(deck.getSnapshot().offline).toBe(false);
  });

  it('starts over after a feed restart: drops the deck and may show seen products again', async () => {
    answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
    answers.push(async () => slate('s2'));
    answers.push(async () => slate('s3', 'a', 'b', 'c', 'd'));
    build();
    await flush();
    deck.swipe('LIKE');
    q.state.swiped.clear(); // Core has answered for it, so it is no longer waiting on the phone
    await flush();
    deck.reload();
    await flush();
    expect(ids()).toEqual(['a', 'b', 'c', 'd']);
  });

  describe('out of focus', () => {
    it('fetches nothing: not when it starts, nor for a new identity, a retry, a filter or a restart', async () => {
      answers.push(async () => slate('men', 'm1', 'm2', 'm3', 'm4'));
      build('WOMEN', false);
      await flush();
      q.state.ready = false;
      q.notify();
      q.state.ready = true;
      q.notify();
      deck.retry();
      deck.setFilter('MEN');
      deck.reload();
      await flush();
      expect(fetches).toEqual([]);

      // Back in front: one load, with the filter it was given last.
      deck.setActive(true);
      await flush();
      expect(fetches).toEqual(['MEN']);
      expect(ids()).toEqual(['m1', 'm2', 'm3', 'm4']);
    });

    it('fetches nothing when the queue frees up while it is out of focus, and loads once back in front', async () => {
      answers.push(async () => slate('s1', 'a', 'b', 'c', 'd'));
      answers.push(async () => slate('s2', 'e', 'f', 'g', 'h'));
      q.state.capacity = 'paused';
      build();
      await flush();
      expect(deck.getSnapshot().status).toBe('saving');

      deck.setActive(false);
      q.state.capacity = 'ok';
      q.notify();
      await flush();
      expect(fetches).toEqual([]);

      deck.setActive(true);
      await flush();
      expect(fetches).toEqual(['WOMEN']);
      expect(ids()).toEqual(['a', 'b', 'c', 'd']);

      // Nothing skipped since: leaving and coming back loads nothing more.
      deck.setActive(false);
      deck.setActive(true);
      await flush();
      expect(fetches).toEqual(['WOMEN']);
    });
  });

  it('ignores a slate that arrives after the deck stopped', async () => {
    let late: ((value: Slate<Product>) => void) | undefined;
    answers.push(() => new Promise((resolve) => (late = resolve)));
    build();
    stop();
    late?.(slate('s1', 'a', 'b', 'c', 'd'));
    await flush();
    expect(ids()).toEqual([]);
  });
});
