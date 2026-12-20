/**
 * The swipe queue's rules (architecture section 12), with no I/O: what a queued swipe holds, how
 * Core's answer for each swipe decides its state, and the capacity limits.
 */

/** What a swipe can say. SAVE (down, to a closet) came with closets in P4b; ORDER is Core's, never sent by the deck. */
export type SwipeAction = 'LIKE' | 'DISLIKE' | 'CART' | 'SAVE';

export type OpenState = 'pending' | 'in_flight' | 'retryable';
export type FinalState = 'recorded' | 'skipped' | 'rejected';
export type EventState = OpenState | FinalState;

/** Core's `SwipeEventStatus`. */
export type SwipeEventStatus = 'RECORDED' | 'DUPLICATE' | 'SKIPPED' | 'INVALID';

export interface SwipeEvent {
  clientEventId: string;
  productId: string;
  action: SwipeAction;
  slateId: string | null;
  position: number | null;
  dwellMs: number | null;
  createdAt: number;
}

export interface SwipeEventResult {
  clientEventId: string;
  status: string;
  code?: string | null;
  field?: string | null;
}

/** What one queued swipe became after a send. */
export type Outcome =
  | { clientEventId: string; state: 'recorded'; duplicate: boolean }
  | { clientEventId: string; state: 'skipped' }
  | { clientEventId: string; state: 'rejected'; code: string; field: string | null }
  /** No usable answer for this swipe: it stays queued and is sent again. */
  | { clientEventId: string; state: 'retryable' };

// Core's bounds (shazlo/feed/services.py). A value outside them would be refused as INVALID,
// so it is clamped when the swipe is made rather than lost.
export const MAX_POSITION = 1000;
export const MAX_DWELL_MS = 3_600_000;

/** Core's MAX_BATCH (shazlo/feed/graphql.py). */
export const BATCH_SIZE_MAX = 50;
/** Send once this many swipes wait, or after FLUSH_IDLE_MS without a swipe. */
export const FLUSH_PENDING_COUNT = 5;
export const FLUSH_IDLE_MS = 3_000;
export const BACKOFF_BASE_MS = 1_000;
export const BACKOFF_CAP_MS = 300_000;

/** Unsent swipes above which the deck stops loading cards, and below which it starts again. */
export const SOFT_LIMIT_OPEN = 500;
export const SOFT_LIMIT_RESUME_OPEN = 250;
/** Unsent swipes at which the deck refuses new swipes. Nothing is ever dropped to make room. */
export const HARD_LIMIT_OPEN = 5_000;
/** Refused swipes kept for reporting; only these are ever pruned. */
export const DEAD_LETTER_MAX = 200;
/** How long a decided swipe is kept, for "Saving…" and the slate filter. */
export const FINAL_RETENTION_MS = 24 * 60 * 60 * 1000;

function clampInt(value: number | null, max: number): number | null {
  if (value === null || !Number.isFinite(value)) return null;
  return Math.min(max, Math.max(0, Math.round(value)));
}

export function newSwipeEvent(params: {
  clientEventId: string;
  productId: string;
  action: SwipeAction;
  slateId: string | null;
  position: number | null;
  dwellMs: number | null;
  now: number;
}): SwipeEvent {
  return {
    clientEventId: params.clientEventId,
    productId: params.productId,
    action: params.action,
    slateId: params.slateId,
    position: clampInt(params.position, MAX_POSITION),
    dwellMs: clampInt(params.dwellMs, MAX_DWELL_MS),
    createdAt: params.now,
  };
}

/**
 * Pairs each sent swipe with its own result. Core answers one result per input in order, but the
 * pairing is by `clientEventId`, so a missing, extra or reordered result cannot settle the wrong
 * swipe. A swipe with no result, or with a status this app does not know, stays queued.
 */
export function outcomesFor(sentIds: readonly string[], results: readonly SwipeEventResult[]): Outcome[] {
  const byId = new Map(results.map((result) => [result.clientEventId, result]));
  return sentIds.map((clientEventId): Outcome => {
    const result = byId.get(clientEventId);
    switch (result?.status) {
      case 'RECORDED':
        return { clientEventId, state: 'recorded', duplicate: false };
      case 'DUPLICATE':
        return { clientEventId, state: 'recorded', duplicate: true };
      case 'SKIPPED':
        return { clientEventId, state: 'skipped' };
      case 'INVALID':
        return { clientEventId, state: 'rejected', code: result.code ?? 'invalid', field: result.field ?? null };
      default:
        return { clientEventId, state: 'retryable' };
    }
  });
}

export type Capacity = 'ok' | 'paused' | 'full';

/** The Liked tab's view of likes in the queue (architecture section 8). */
export interface LikeProgress {
  /** Likes Core has not answered yet: the "Saving…" row. */
  saving: number;
  /** Likes Core answered without keeping (skipped or refused) since a given time. */
  notKept: number;
}

/**
 * Whether the deck may load more cards and take more swipes. Between the two soft thresholds the
 * answer depends on where it was, so refills do not flap on and off around one number.
 */
export function capacityFor(openCount: number, previous: Capacity): Capacity {
  if (openCount >= HARD_LIMIT_OPEN) return 'full';
  if (openCount >= SOFT_LIMIT_OPEN) return 'paused';
  if (previous !== 'ok' && openCount >= SOFT_LIMIT_RESUME_OPEN) return 'paused';
  return 'ok';
}
