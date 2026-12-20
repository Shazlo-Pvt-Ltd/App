import { useApolloClient } from '@apollo/client/react';
import { useEffect, useMemo, useSyncExternalStore } from 'react';

import { logger } from '../../../infrastructure/monitoring/logger';
import { whenReconnected } from '../../../infrastructure/network/connectivity';
import { newId } from '../../../lib/uuid';
import { fetchSlate, type FeedGender, type FeedProduct } from '../api/feed';
import { createDeckController } from '../deck/deckController';
import { useSwipeQueue } from '../swipe-events/SwipeQueueContext';

/**
 * The deck for the person signed in now. A new identity brings a new client, and with it a new
 * deck, so one person's slates are never fetched or shown with another's client. Creating a
 * controller does nothing by itself; it starts in the effect and stops when the screen goes.
 */
export function useDeck(gender: FeedGender) {
  const client = useApolloClient();
  const queue = useSwipeQueue();
  const deck = useMemo(
    () =>
      createDeckController<FeedProduct, FeedGender>(
        { fetchSlate: (chosen) => fetchSlate(client, chosen), queue, now: Date.now, newId, log: logger },
        gender,
      ),
    // The collection is passed on below; a change of it must not throw the deck away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [client, queue],
  );
  useEffect(() => deck.start(), [deck]);
  useEffect(() => deck.setGender(gender), [deck, gender]);
  // Back online after a load found no network: load again without waiting for Try again.
  useEffect(() => whenReconnected(deck.reconnected), [deck]);
  const snapshot = useSyncExternalStore(deck.subscribe, deck.getSnapshot);
  return { ...snapshot, swipe: deck.swipe, hold: deck.hold, retry: deck.retry, reload: deck.reload };
}
