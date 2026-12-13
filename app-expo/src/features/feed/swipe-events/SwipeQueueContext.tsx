import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

import type { Capacity, SwipeEvent } from './domain/queue';

/**
 * What the deck needs from the swipe queue of the identity signed in now. The application layer
 * provides it and swaps what is behind it when the identity changes (architecture section 9).
 */
export interface SwipeQueue {
  /** Changes when the identity's queue opens or closes, so screens can re-read. */
  subscribe(listener: () => void): () => void;
  /** False while no identity is signed in, or its database is still opening. */
  isReady(): boolean;
  /** `unavailable`: there is no open queue, so the swipe cannot be kept. */
  record(event: SwipeEvent): 'queued' | 'full' | 'unavailable';
  /** Products with a swipe Core has not answered yet (the slate filter). */
  swipedProductIds(): ReadonlySet<string>;
  capacity(): Capacity;
}

const SwipeQueueContext = createContext<SwipeQueue | null>(null);

export function SwipeQueueProvider({ queue, children }: { queue: SwipeQueue; children: ReactNode }) {
  return <SwipeQueueContext.Provider value={queue}>{children}</SwipeQueueContext.Provider>;
}

export function useSwipeQueue(): SwipeQueue {
  const queue = useContext(SwipeQueueContext);
  if (!queue) throw new Error('useSwipeQueue must be used inside SwipeQueueProvider');
  return queue;
}

/** True once this identity's queue is open; re-renders when that changes. */
export function useSwipeQueueReady(): boolean {
  const queue = useSwipeQueue();
  return useSyncExternalStore(queue.subscribe, queue.isReady);
}
