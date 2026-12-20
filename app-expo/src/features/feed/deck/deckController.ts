/**
 * The swipe deck's state (architecture section 12): which cards are in it, loading slates, and
 * turning a swipe into a queued event before the next card becomes the top one.
 *
 * - A swipe leaves the deck only once the queue has stored it. When the queue is full or not
 *   open, the card stays and the caller is told why.
 * - An add to bag is held: the card leaves at once, and its CART event is queued only when Core
 *   has added it to the bag. A refused add puts the card back on top.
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
  /** The last attempt to load cards found no network; the cards left can still be swiped. */
  offline: boolean;
}

export type SwipeOutcome = 'swiped' | 'full' | 'unavailable' | 'empty';

/** A card taken off the top before its swipe may be stored, while the bag is asked. */
export interface HeldSwipe {
  /** Queues the swipe with the position and dwell it had when the card left. */
  commit(): SwipeOutcome;
  /** Puts the card back on top, unless the deck was dropped since. */
  restore(): void;
}

/** Q is what the deck is asked for: the collection, and since P5 its filters. */
export interface DeckDeps<P, Q> {
  fetchSlate(query: Q): Promise<Slate<P>>;
  /** Whether two queries ask Core for the same; the same one never drops the deck. Default: `===`. */
  sameQuery?(a: Q, b: Q): boolean;
  queue: SwipeQueue;
  now(): number;
  newId(): string;
  log: { warn(message: string, data?: Record<string, unknown>): void };
}

export interface DeckController<P, Q> {
  getSnapshot(): DeckSnapshot<P>;
  subscribe(listener: () => void): () => void;
  swipe(action: SwipeAction): SwipeOutcome;
  /** Takes the top card off without queueing its swipe yet; settle it once, with commit or restore. */
  hold(action: SwipeAction): HeldSwipe | Exclude<SwipeOutcome, 'swiped'>;
  /** Another collection or other filters: drops the deck and loads for them. */
  setQuery(query: Q): void;
  /** Tries the feed again after offline or an error. */
  retry(): void;
  /** The network came back: loads again at once if the last load found no network. */
  reconnected(): void;
  /** After Core's feedRestart: forget this deck and load from the start. */
  reload(): void;
  /** Follows the queue and loads cards; the returned function stops both. Can start again. */
  start(): () => void;
}

function isOffline(error: unknown): boolean {
  return (error as Partial<AppError> | null)?.kind === 'network';
}

export function createDeckController<P extends { id: string }, Q>(
  deps: DeckDeps<P, Q>,
  initialQuery: Q,
): DeckController<P, Q> {
  const { queue } = deps;
  const listeners = new Set<() => void>();
  let query = initialQuery;
  const sameQuery = deps.sameQuery ?? ((a: Q, b: Q) => a === b);
  let cards: DeckCard<P>[] = [];
  let status: DeckStatus = 'loading';
  /** Raised whenever the deck is dropped; a slate fetched for an older value is ignored. */
  let generation = 0;
  let loading = false;
  let topShownAt = deps.now();
  let wasReady = queue.isReady();
  let offline = false;
  /** Raised when the identity changes or the deck stops: a held swipe of an older one is not queued. */
  let identity = 0;
  /** Products swiped from this deck since the identity started, in case the queue forgot them. */
  const seen = new Set<string>();
  let snapshot: DeckSnapshot<P> = { cards, status, full: queue.capacity() === 'full', offline };

  function publish(): void {
    snapshot = { cards, status, full: queue.capacity() === 'full', offline };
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
      // A swipe Core answers after this moment may not be known to the slate it is picking.
      const askedAt = deps.now();
      try {
        slate = await deps.fetchSlate(query);
      } catch (error) {
        if (mine !== generation) return;
        loading = false;
        offline = isOffline(error);
        deps.log.warn('Feed could not load', { offline });
        if (cards.length === 0) status = isOffline(error) ? 'offline' : 'error';
        publish();
        return;
      }
      if (mine !== generation) return;
      offline = false;
      const inDeck = new Set(cards.map((card) => card.product.id));
      cards = [...cards, ...slateFilter(slate, { swiped: queue.swipedProductIds(askedAt), inDeck, seen })];
      if (slate.products.length === 0 || cards.length >= REFILL_BELOW_CARDS) break;
    }
    loading = false;
    if (wasEmpty && cards.length > 0) topShownAt = deps.now();
    status = cards.length > 0 ? 'ready' : 'seen_all';
    publish();
  }

  /** The top card leaves; the next one becomes the top. */
  function advance(top: DeckCard<P>, now: number): void {
    seen.add(top.product.id);
    cards = cards.slice(1);
    topShownAt = now;
    if (cards.length === 0) status = 'loading';
    publish();
    void refill();
  }

  function onQueueChange(): void {
    const ready = queue.isReady();
    if (ready !== wasReady) {
      // Another identity (or none): nothing of the last one's deck may stay on screen.
      wasReady = ready;
      identity += 1;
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
      advance(top, now);
      return 'swiped';
    },

    hold(action) {
      const top = cards[0];
      if (!top) return 'empty';
      // Refused now rather than after the bag has changed.
      if (!queue.isReady()) return 'unavailable';
      if (queue.capacity() === 'full') return 'full';
      const heldAt = deps.now();
      const dwellMs = heldAt - topShownAt;
      const heldGeneration = generation;
      const heldIdentity = identity;
      let settled = false;
      advance(top, heldAt);
      return {
        commit() {
          if (settled || heldIdentity !== identity) return 'unavailable';
          settled = true;
          const recorded = queue.record(
            newSwipeEvent({
              clientEventId: deps.newId(),
              productId: top.product.id,
              action,
              slateId: top.slateId,
              position: top.position,
              dwellMs,
              now: heldAt,
            }),
          );
          if (recorded !== 'queued') deps.log.warn('A held swipe could not be queued', { outcome: recorded });
          publish();
          return recorded === 'queued' ? 'swiped' : recorded;
        },
        restore() {
          if (settled) return;
          settled = true;
          if (heldGeneration !== generation) return;
          if (cards.some((card) => card.product.id === top.product.id)) return;
          cards = [top, ...cards];
          topShownAt = deps.now();
          status = 'ready';
          publish();
        },
      };
    },

    setQuery(next) {
      if (sameQuery(next, query)) return;
      query = next;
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

    reconnected() {
      if (!offline || loading) return;
      if (cards.length === 0) {
        status = 'loading';
        publish();
      }
      void refill();
    },

    reload() {
      drop();
      seen.clear();
      publish();
      void refill();
    },

    start() {
      const unsubscribe = queue.subscribe(onQueueChange);
      onQueueChange();
      return () => {
        unsubscribe();
        // A slate still on its way, or a held swipe, belongs to a stopped deck.
        generation += 1;
        identity += 1;
        loading = false;
      };
    },
  };
}
