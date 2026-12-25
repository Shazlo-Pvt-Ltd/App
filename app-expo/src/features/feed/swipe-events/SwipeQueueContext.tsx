import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';

import type { Capacity, LikeProgress, SwipeEvent } from './domain/queue';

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
  /** Products with a swipe Core has not answered, or answered at or after `answeredSince` (the slate filter). */
  swipedProductIds(answeredSince: number): ReadonlySet<string>;
  capacity(): Capacity;
  /** Sends what is waiting now. Resolves once a sending round is over, sent or not. */
  flush(): Promise<void>;
  /** Likes on their way to Core, and likes it answered without keeping since `since`. */
  likeProgress(since: number): LikeProgress;
  /**
   * Told after each sending round. Apart from `subscribe` so the deck is not redrawn after every
   * round; the Liked tab reads `likeProgress` again.
   */
  subscribeRounds(listener: () => void): () => void;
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

const NO_PROGRESS: LikeProgress = { saving: 0, notKept: 0 };

/**
 * The likes of this identity still being saved, and those Core did not keep since `since`; read
 * again after each sending round and when the identity's queue opens or closes.
 */
export function useLikeProgress(since: number): LikeProgress {
  const queue = useSwipeQueue();
  const [progress, setProgress] = useState<LikeProgress>(NO_PROGRESS);
  useEffect(() => {
    const read = () => {
      const next = queue.isReady() ? queue.likeProgress(since) : NO_PROGRESS;
      setProgress((current) => (current.saving === next.saving && current.notKept === next.notKept ? current : next));
    };
    read();
    const stopRounds = queue.subscribeRounds(read);
    const stopQueue = queue.subscribe(read);
    return () => {
      stopRounds();
      stopQueue();
    };
  }, [queue, since]);
  return progress;
}
