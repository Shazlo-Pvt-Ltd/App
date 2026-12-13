import { AppError } from '../../../infrastructure/graphql/errors';
import { createDeckController, type DeckController } from '../deck/deckController';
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
    swiped: new Set<string>(),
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
    swipedProductIds: () => state.swiped,
    capacity: () => state.capacity,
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
let deck: DeckController<Product, Gender>;
let stop: () => void;

function build(gender: Gender = 'WOMEN') {
  let id = 0;
  deck = createDeckController<Product, Gender>(
    {
      fetchSlate: (chosen) => {
        fetches.push(chosen);
        const answer = answers.shift();
        return answer ? answer() : Promise.resolve(slate('empty'));
      },
      queue: q.queue,
      now: () => now,
      newId: () => `event-${(id += 1)}`,
      log: { warn: jest.fn() },
    },
    gender,
  );
  stop = deck.start();
}

const ids = () => deck.getSnapshot().cards.map((card) => card.product.id);

beforeEach(() => {
  now = 10_000;
  fetches = [];
  answers = [];
  q = fakeQueue();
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

  it('drops the deck and loads the other collection when WOMAN / MAN changes, ignoring the old answer', async () => {
    let late: ((value: Slate<Product>) => void) | undefined;
    answers.push(() => new Promise((resolve) => (late = resolve)));
    answers.push(async () => slate('men', 'm1', 'm2', 'm3', 'm4'));
    build('WOMEN');
    deck.setGender('MEN');
    late?.(slate('women', 'w1', 'w2', 'w3', 'w4'));
    await flush();
    expect(fetches).toEqual(['WOMEN', 'MEN']);
    expect(ids()).toEqual(['m1', 'm2', 'm3', 'm4']);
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
