import { useApolloClient } from '@apollo/client/react';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { logger } from '../../../infrastructure/monitoring/logger';
import { newId } from '../../../lib/uuid';
import { fetchSlate, type FeedProduct } from '../api/feed';
import { createDeckController, type DeckController } from '../deck/deckController';
import { deckSwipes } from '../deck/deckSwipes';
import { feedRestarts } from '../deck/feedRestarts';
import { feedInputKey, type FeedInputValue } from '../domain/filters';
import { useSwipeQueue } from '../swipe-events/SwipeQueueContext';

export interface UseDeckOptions {
  /**
   * Whether this deck is the one in front (the route passes its focus; true when left out). A deck
   * out of focus, such as Discover under a store's deck, fetches nothing and keeps its cards when the
   * shared filters change or the feed is restarted from another deck. Back in front, it takes the
   * latest input, starts over if the feed was restarted meanwhile, and loads what it skipped.
   */
  active?: boolean;
}

/** What a deck was last given: the meaning of its input (feedInputKey) and the feed restarts it has seen. */
interface Given {
  deck: DeckController<FeedProduct, FeedInputValue>;
  key: string;
  restarts: number;
}

/**
 * The deck for the person signed in now, for one FeedInput. A new identity brings a new client, and
 * with it a new deck, so one person's slates are never fetched or shown with another's client.
 * Creating a controller does nothing by itself; it starts in the effect and stops when the screen
 * goes. An input with the same meaning as the last one the deck was given (feedInputKey) keeps the
 * deck as it is, however the input changed in between while it was out of focus.
 */
export function useDeck(input: FeedInputValue, options: UseDeckOptions = {}) {
  const { active = true } = options;
  const client = useApolloClient();
  const queue = useSwipeQueue();
  const key = feedInputKey(input);
  // The key is the dependency: a new object with the same meaning is the same input.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => input, [key]);
  const restarts = useSyncExternalStore(feedRestarts.subscribe, feedRestarts.getSnapshot);
  // The deck, with what it starts from: its input, the restarts so far, and whether it is in front.
  const created = useMemo<Given>(
    () => ({
      deck: createDeckController<FeedProduct, FeedInputValue>(
        {
          fetchSlate: (chosen) => fetchSlate(client, chosen),
          queue,
          swipes: deckSwipes,
          now: Date.now,
          newId,
          log: logger,
        },
        stable,
        active,
      ),
      key,
      restarts,
    }),
    // The input, the restarts and the focus are passed on below; their changes must not throw it away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, queue],
  );
  const { deck } = created;
  const given = useRef(created);

  useEffect(() => deck.start(), [deck]);
  useEffect(() => {
    if (!active) {
      deck.setActive(false);
      return;
    }
    const last = given.current.deck === deck ? given.current : created;
    given.current = { deck, key, restarts };
    // A deck coming back into focus is still out of focus here, so whatever changed loads once.
    if (key !== last.key) deck.setFilter(stable);
    if (restarts !== last.restarts) deck.reload();
    deck.setActive(true);
  }, [created, deck, key, stable, restarts, active]);

  /** Core's feed was restarted from this deck: it starts over now, every other deck once in front. */
  const reload = useCallback(() => {
    const last = given.current.deck === deck ? given.current : created;
    given.current = { ...last, restarts: feedRestarts.restarted() };
    deck.reload();
  }, [created, deck]);

  const snapshot = useSyncExternalStore(deck.subscribe, deck.getSnapshot);
  /** Sends the swipes still on the phone: before a restart, which only covers what Core has. */
  const sendSwipes = useCallback(() => queue.flush(), [queue]);
  return { ...snapshot, swipe: deck.swipe, hold: deck.hold, retry: deck.retry, reload, sendSwipes };
}
