/**
 * The swipe deck's state (architecture section 12): which cards are in it, loading slates, and
 * turning a swipe into a queued event before the next card becomes the top one.
 *
 * - A swipe leaves the deck only once the queue has stored it. When the queue is full or not
 *   open, the card stays and the caller is told why.
 * - The feed is fetched whenever fewer than REFILL_BELOW_CARDS remain, at most
 *   1 + EXTRA_FEED_CALLS_MAX calls in a row, and never while the queue is too long.
 * - Changing WOMAN / MAN or the identity drops the deck and loads again; an answer to an older
 *   request is ignored.
 */
import type { AppError } from '../../../infrastructure/graphql/errors';
import {
  EXTRA_FEED_CALLS_MAX,
  REFILL_BELOW_CARDS,
  slateFilter,
  type DeckCard,
  type DeckStatus,
  type Slate,
} from '../domain/deck';
import { newSwipeEvent, type SwipeAction } from '../swipe-events/domain/queue';
import type { SwipeQueue } from '../swipe-events/SwipeQueueContext';

export interface DeckSnapshot<P> {
  cards: readonly DeckCard<P>[];
  status: DeckStatus;
  /** The queue refuses new swipes until older ones are sent. */
  full: boolean;
}

export type SwipeOutcome = 'swiped' | 'full' | 'unavailable' | 'empty';

export interface DeckDeps<P, G> {
  fetchSlate(gender: G): Promise<Slate<P>>;
  queue: SwipeQueue;
  now(): number;
  newId(): string;
  log: { warn(message: string, data?: Record<string, unknown>): void };
}

export interface DeckController<P, G> {
  getSnapshot(): DeckSnapshot<P>;
  subscribe(listener: () => void): () => void;
  swipe(action: SwipeAction): SwipeOutcome;
  setGender(gender: G): void;
  /** Tries the feed again after offline or an error. */
  retry(): void;
  /** Follows the queue and loads cards; the returned function stops both. Can start again. */
  start(): () => void;
}

function isOffline(error: unknown): boolean {
  return (error as Partial<AppError> | null)?.kind === 'network';
}

export function createDeckController<P extends { id: string }, G>(
  deps: DeckDeps<P, G>,
  initialGender: G,
): DeckController<P, G> {
  const { queue } = deps;
  const listeners = new Set<() => void>();
  let gender = initialGender;
  let cards: DeckCard<P>[] = [];
  let status: DeckStatus = 'loading';
  /** Raised whenever the deck is dropped; a slate fetched for an older value is ignored. */
  let generation = 0;
  let loading = false;
  let topShownAt = deps.now();
  let wasReady = queue.isReady();
  /** Products swiped from this deck since the identity started, in case the queue forgot them. */
  const seen = new Set<string>();
  let snapshot: DeckSnapshot<P> = { cards, status, full: queue.capacity() === 'full' };

  function publish(): void {
    snapshot = { cards, status, full: queue.capacity() === 'full' };
    listeners.forEach((listener) => listener());
  }

  function drop(): void {
    generation += 1;
    loading = false;
    cards = [];
    status = 'loading';
  }

  async function refill(): Promise<void> {
    if (loading || cards.length >= REFILL_BELOW_CARDS || !queue.isReady()) return;
    if (queue.capacity() !== 'ok') {
      if (cards.length === 0) {
        status = 'saving';
        publish();
      }
      return;
    }
    loading = true;
    const mine = generation;
    const wasEmpty = cards.length === 0;
    for (let call = 0; call <= EXTRA_FEED_CALLS_MAX; call += 1) {
      let slate: Slate<P>;
      try {
        slate = await deps.fetchSlate(gender);
      } catch (error) {
        if (mine !== generation) return;
        loading = false;
        deps.log.warn('Feed could not load', { offline: isOffline(error) });
        if (cards.length === 0) status = isOffline(error) ? 'offline' : 'error';
        publish();
        return;
      }
      if (mine !== generation) return;
      const inDeck = new Set(cards.map((card) => card.product.id));
      cards = [...cards, ...slateFilter(slate, { swiped: queue.swipedProductIds(), inDeck, seen })];
      if (slate.products.length === 0 || cards.length >= REFILL_BELOW_CARDS) break;
    }
    loading = false;
    if (wasEmpty && cards.length > 0) topShownAt = deps.now();
    status = cards.length > 0 ? 'ready' : 'seen_all';
    publish();
  }

  function onQueueChange(): void {
    const ready = queue.isReady();
    if (ready !== wasReady) {
      // Another identity (or none): nothing of the last one's deck may stay on screen.
      wasReady = ready;
      drop();
      seen.clear();
    }
    publish();
    void refill();
  }

  return {
    getSnapshot: () => snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    swipe(action) {
      const top = cards[0];
      if (!top) return 'empty';
      const now = deps.now();
      const event = newSwipeEvent({
        clientEventId: deps.newId(),
        productId: top.product.id,
        action,
        slateId: top.slateId,
        position: top.position,
        dwellMs: now - topShownAt,
        now,
      });
      const recorded = queue.record(event);
      if (recorded !== 'queued') {
        publish();
        return recorded;
      }
      seen.add(top.product.id);
      cards = cards.slice(1);
      topShownAt = now;
      if (cards.length === 0) status = 'loading';
      publish();
      void refill();
      return 'swiped';
    },

    setGender(next) {
      if (next === gender) return;
      gender = next;
      drop();
      publish();
      void refill();
    },

    retry() {
      if (cards.length > 0 || loading) return;
      status = 'loading';
      publish();
      void refill();
    },

    start() {
      const unsubscribe = queue.subscribe(onQueueChange);
      onQueueChange();
      return () => {
        unsubscribe();
        // A slate still on its way belongs to a stopped deck.
        generation += 1;
        loading = false;
      };
    },
  };
}
