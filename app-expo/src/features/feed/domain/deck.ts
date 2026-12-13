/**
 * The deck's rules (architecture section 12, "Feed independence"), with no I/O.
 */

export interface Slate<P> {
  slateId: string;
  products: readonly P[];
}

export interface DeckCard<P> {
  product: P;
  slateId: string;
  /** Where Core placed it in its slate, sent back with the swipe. */
  position: number;
}

/** What the deck shows when it has no card. */
export type DeckStatus =
  | 'loading'
  | 'ready'
  /** Core has nothing new for this person and these choices. */
  | 'seen_all'
  /** No card, and the feed could not be reached. */
  | 'offline'
  /** No card, and Core refused or answered something unexpected. */
  | 'error'
  /** Too many swipes still waiting to be sent: loading pauses until they go out. */
  | 'saving';

/** Refill when fewer than this many cards are left. */
export const REFILL_BELOW_CARDS = 4;
/** Calls after the first when a slate comes back empty after filtering. */
export const EXTRA_FEED_CALLS_MAX = 2;
/** Cards mounted at once (section 15). */
export const MOUNTED_CARDS = 3;

/**
 * The products of a slate worth showing: not swiped by this person (sent or not), not already in
 * the deck, not seen this session, and each once. Core already excludes swiped products, but not
 * the ones still waiting in this phone's queue.
 */
export function slateFilter<P extends { id: string }>(
  slate: Slate<P>,
  exclude: { swiped: ReadonlySet<string>; inDeck: ReadonlySet<string>; seen: ReadonlySet<string> },
): DeckCard<P>[] {
  const taken = new Set<string>();
  const cards: DeckCard<P>[] = [];
  slate.products.forEach((product, position) => {
    const id = product.id;
    if (exclude.swiped.has(id) || exclude.inDeck.has(id) || exclude.seen.has(id) || taken.has(id)) return;
    taken.add(id);
    cards.push({ product, slateId: slate.slateId, position });
  });
  return cards;
}
