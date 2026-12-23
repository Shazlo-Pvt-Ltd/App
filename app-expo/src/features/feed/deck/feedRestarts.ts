/**
 * How many times Start swiping again has restarted Core's feed since launch. feedRestart moves the
 * seen marker of the person's whole feed, not one deck's (decision D8), so every deck has to start
 * over, not only the one that asked: a deck out of focus does once it is in front again. A new
 * identity brings new decks, which start from the count as it is then.
 */
export interface FeedRestarts {
  getSnapshot(): number;
  subscribe(listener: () => void): () => void;
  /** Core's feed was restarted: counts it, tells every deck, and gives the new count. */
  restarted(): number;
}

export function createFeedRestarts(): FeedRestarts {
  let count = 0;
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => count,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    restarted() {
      count += 1;
      listeners.forEach((listener) => listener());
      return count;
    },
  };
}

/** This app's one count, shared by Discover and every store's deck. */
export const feedRestarts = createFeedRestarts();
