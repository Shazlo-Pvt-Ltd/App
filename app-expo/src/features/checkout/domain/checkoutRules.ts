/**
 * The client's side of B21 checkout (architecture section 11.2): the phases, and what to do
 * with Core's answer when the app is not sure how an earlier request ended. Pure.
 *
 * Core is authoritative: the quote, the status, the reason and the orders all come from Core and
 * are held in memory. The phone keeps only a pointer (`startKey`, `attemptId`, `phase`).
 */

/** Phases as section 11.2 names them. `reconciling` is shown while the outcome is unknown. */
export type Phase = 'idle' | 'starting' | 'open' | 'confirming' | 'cancelling' | 'reconciling' | 'committed' | 'closed';

/**
 * What the stored pointer's phase records: the last request sent, or its known end. The pointer
 * never stores `reconciling`, because reconciling needs to know which request was last sent
 * ("open, and the last phase was confirming"); any stored phase other than `idle` is reconciled
 * with Core when the app opens.
 */
export type StoredPhase = Exclude<Phase, 'idle' | 'reconciling'>;

export interface Pointer {
  startKey: string;
  /** Known once Core has answered a start (or named the attempt in a conflict). */
  attemptId: string | null;
  phase: StoredPhase;
  updatedAt: number;
}

/** Core's CheckoutAttemptStatus. */
export type AttemptStatus = 'OPEN' | 'COMMITTED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';

/** Core's CheckoutAttemptReason. */
export type AttemptReason =
  | 'SUPERSEDED'
  | 'CANCELLED_BY_CUSTOMER'
  | 'EXPIRED'
  | 'CART_CHANGED'
  | 'PRICE_CHANGED'
  | 'STOCK_UNAVAILABLE'
  | 'NOT_SERVICEABLE'
  | 'VENDOR_NOT_APPROVED'
  | 'PAYMENT_UNAVAILABLE';

const STATUSES: readonly AttemptStatus[] = ['OPEN', 'COMMITTED', 'REJECTED', 'CANCELLED', 'EXPIRED'];
const REASONS: readonly AttemptReason[] = [
  'SUPERSEDED',
  'CANCELLED_BY_CUSTOMER',
  'EXPIRED',
  'CART_CHANGED',
  'PRICE_CHANGED',
  'STOCK_UNAVAILABLE',
  'NOT_SERVICEABLE',
  'VENDOR_NOT_APPROVED',
  'PAYMENT_UNAVAILABLE',
];

/**
 * `attempt_closed` carries the stored status and reason in Core's database spelling
 * ("rejected", "cart_changed"); these read them as the GraphQL enums. Null when unrecognised.
 */
export function statusFromCore(value: unknown): AttemptStatus | null {
  const upper = typeof value === 'string' ? value.toUpperCase() : '';
  return STATUSES.find((status) => status === upper) ?? null;
}

export function reasonFromCore(value: unknown): AttemptReason | null {
  const upper = typeof value === 'string' ? value.toUpperCase() : '';
  return REASONS.find((reason) => reason === upper) ?? null;
}

/** What a status lookup (`checkoutAttempt(id)` or `checkoutAttemptByKey(key)`) gave. */
export type Lookup =
  | { kind: 'found'; status: AttemptStatus }
  /** Core answered null: missing, or not this person's. */
  | { kind: 'not_found' }
  /** No usable answer (offline, timeout, Core unavailable). */
  | { kind: 'unreachable' };

export type ReconcileStep =
  /** The start never reached Core, or the attempt is not this person's: back to idle. */
  | { kind: 'clear' }
  /** Open, and a confirm was the last request: send it again. Safe: it can only commit this quote. */
  | { kind: 'resend_confirm' }
  /** Open, and a cancel was the last request: send it again. */
  | { kind: 'resend_cancel' }
  /** Open after a start: show the review again, with Core's quote. */
  | { kind: 'review' }
  /** Orders placed: show them, refresh the orders list and the bag. */
  | { kind: 'committed' }
  /** Ended without an order: say why, and fetch the bag fresh. */
  | { kind: 'closed' }
  /** Ask again later, with backoff. */
  | { kind: 'retry_later' };

/** The reconciliation table of section 11.2, one row per case. Core's answer always wins. */
export function reconcileStep(lastPhase: StoredPhase, lookup: Lookup): ReconcileStep {
  switch (lookup.kind) {
    case 'unreachable':
      return { kind: 'retry_later' };
    case 'not_found':
      return { kind: 'clear' };
    case 'found':
      switch (lookup.status) {
        case 'COMMITTED':
          return { kind: 'committed' };
        case 'REJECTED':
        case 'CANCELLED':
        case 'EXPIRED':
          return { kind: 'closed' };
        case 'OPEN':
          if (lastPhase === 'confirming') return { kind: 'resend_confirm' };
          if (lastPhase === 'cancelling') return { kind: 'resend_cancel' };
          return { kind: 'review' };
      }
  }
}

/**
 * Rule 1: no new start key while an attempt may still place an order. A pointer in `committed`
 * or `closed` is terminal; any other stored phase must be fenced (cancelled) first.
 */
export function needsFence(pointer: Pointer | null): boolean {
  return pointer !== null && pointer.phase !== 'committed' && pointer.phase !== 'closed';
}
