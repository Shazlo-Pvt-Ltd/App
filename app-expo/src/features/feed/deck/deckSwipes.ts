/**
 * Tells every mounted deck which piece was just swiped. Discover and a store's deck load their own
 * cards, so both can hold the same piece; without this, one liked in the store would still come up
 * in Discover, and passing on it there would take the like back.
 */
export interface DeckSwipes {
  /** The swipe is in the queue: the piece leaves every deck. */
  swiped(productId: string): void;
  subscribe(listener: (productId: string) => void): () => void;
}

export function createDeckSwipes(): DeckSwipes {
  const listeners = new Set<(productId: string) => void>();
  return {
    swiped: (productId) => listeners.forEach((listener) => listener(productId)),
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** This app's one, shared by Discover and every store's deck. */
export const deckSwipes = createDeckSwipes();
