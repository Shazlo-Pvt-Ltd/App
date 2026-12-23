/**
 * Retry policy per GraphQL operation (architecture section 10).
 *
 * "Unknown outcome" means the request may have reached Core but no answer came back (network
 * failure, timeout, 5xx). Only operations that Core makes safe to repeat may be resent then.
 * A response that proves nothing ran (for example `unauthenticated`) is handled by the
 * auth-recovery link and is safe for every operation.
 *
 * Every mutation document must have an entry here; `operationPolicies.test.ts` fails the build
 * otherwise. An unregistered mutation is never retried.
 */

export interface OperationPolicy {
  /** May the same request be resent when its outcome is unknown? */
  readonly unknownOutcomeRetry: boolean;
  /** Total attempts including the first. */
  readonly maxAttempts: number;
}

export type OperationType = 'query' | 'mutation' | 'subscription';

const QUERY_DEFAULT: OperationPolicy = { unknownOutcomeRetry: true, maxAttempts: 4 };
const SAFE_MUTATION: OperationPolicy = { unknownOutcomeRetry: true, maxAttempts: 3 };
const UNSAFE_MUTATION: OperationPolicy = { unknownOutcomeRetry: false, maxAttempts: 1 };
/**
 * Not safe to repeat after an unknown outcome, but safe to resend when Core refused before
 * doing any work (rate_limited, service_unavailable).
 */
const REFUSAL_RETRY_ONLY: OperationPolicy = { unknownOutcomeRetry: false, maxAttempts: 3 };
/** The swipe flusher owns these retries durably (section 12); Apollo sends once. */
const DURABLE_OUTBOX: OperationPolicy = { unknownOutcomeRetry: false, maxAttempts: 1 };

/**
 * Keyed by the operation name in our documents (not Core's field name). Each entry states why
 * repeating is or is not safe, from Core's verified behaviour.
 */
export const MUTATION_POLICIES: Readonly<Record<string, OperationPolicy>> = {
  // startSession is idempotent (shazlo/auth/services.py).
  StartSession: SAFE_MUTATION,
  // The diagnostics screen's copy of startSession (P0 spike 2); same server operation.
  DiagnosticsStartSession: SAFE_MUTATION,
  // completeSignUp answers already_signed_up on a repeat, which the client treats as success.
  CompleteSignUp: SAFE_MUTATION,
  // accountDelete is not repeatable: a repeat with the same token is normally refused
  // unauthenticated `revoked` (Core's revocation floor, set as a best effort after the commit), one
  // with a newer token `account_deleted`; the app treats both as deleted. A lost answer is settled
  // by AccountProbe, never by a resend.
  AccountDelete: UNSAFE_MUTATION,
  // cartAdd adds to the quantity (shazlo/orders/services.py), so a resend after an unknown
  // outcome could add twice; a rate-limit refusal ran nothing and may be resent.
  CartAdd: REFUSAL_RETRY_ONLY,
  // feedRestart moves the restart point to the latest swipe (shazlo/feed/services.py); a repeat
  // with no swipe in between changes nothing.
  FeedRestart: SAFE_MUTATION,
  // likeRemove records an unlike only when the latest action is a like (shazlo/feed/services.py),
  // so a repeat changes nothing.
  LikeRemove: SAFE_MUTATION,
  // cartSetQuantity sets the quantity absolutely and cartRemove is safe to repeat (section 10).
  CartSetQuantity: SAFE_MUTATION,
  CartRemove: SAFE_MUTATION,
  // addressSave with an id edits that address and addressDelete is safe to repeat (section 10). A new
  // address (addressSave without an id) is a separate document, AddressCreate, never auto-retried:
  // a resend after a lost answer could save the address twice.
  AddressUpdate: SAFE_MUTATION,
  AddressDelete: SAFE_MUTATION,
  AddressCreate: UNSAFE_MUTATION,
  // B21 checkout (section 11): a start resent with the same key and request returns the same
  // attempt (a changed request is idempotency_conflict, which the engine resolves); a confirm of
  // a committed attempt returns the same orders and otherwise can only place that attempt's quote;
  // a cancel of an ended attempt returns it unchanged. All three are safe to resend.
  CheckoutStart: SAFE_MUTATION,
  CheckoutConfirm: SAFE_MUTATION,
  CheckoutCancel: SAFE_MUTATION,
  // orderCancel moves the order to cancelled once; a resend after a lost answer is refused as
  // not_cancellable, which would mislead. Sent once; the screen reads the order again instead.
  OrderCancel: UNSAFE_MUTATION,
  // returnRequest moves the order to return_requested once; a resend after a lost answer is refused
  // invalid_transition, which would mislead. Sent once; the screen reads the order again, as for
  // OrderCancel.
  ReturnRequest: UNSAFE_MUTATION,
  // closetCreate makes a new closet each time: a resend after a lost answer could make two.
  ClosetCreate: UNSAFE_MUTATION,
  // closetAddItem: adding a piece that is already in a closet is fine (shazlo/closets/services.py).
  ClosetAddItem: SAFE_MUTATION,
  // closetRemoveItem: removing a piece that is not there is fine (shazlo/closets/services.py).
  ClosetRemoveItem: SAFE_MUTATION,
  // closetAddToCart adds to the bag's quantities like cartAdd: resent only after a refusal that
  // ran nothing.
  ClosetAddToCart: REFUSAL_RETRY_ONLY,
  // closetLeave: leaving a closet you are not in does nothing, so a resend is safe.
  ClosetLeave: SAFE_MUTATION,
  // closetInvite makes a new link each time (at most 10 live): never resent after a lost answer.
  ClosetInvite: UNSAFE_MUTATION,
  // closetInviteRevoke switches off the live links; doing it again changes nothing.
  ClosetInviteRevoke: SAFE_MUTATION,
  // closetJoin gives an existing member the closet back without using a place: safe to resend.
  ClosetJoin: SAFE_MUTATION,
  // closetRename sets the name absolutely (shazlo/closets/services.py), so a repeat changes nothing.
  ClosetRename: SAFE_MUTATION,
  // closetDelete: deleting a closet that is already gone, or one you are not in, does nothing and
  // answers true (shazlo/closets/services.py).
  ClosetDelete: SAFE_MUTATION,
};

/** Mutations the swipe flusher sends; registered separately so the intent is visible. */
export const OUTBOX_MUTATIONS: Readonly<Record<string, OperationPolicy>> = {
  // swipeEventsRecord: a resend is safe (DUPLICATE per clientEventId), but the queue resends
  // from its database with backoff, so Apollo must not also retry.
  SwipeEventsRecord: DURABLE_OUTBOX,
};

export function policyFor(operationName: string, operationType: OperationType): OperationPolicy {
  if (operationType === 'query') return QUERY_DEFAULT;
  return OUTBOX_MUTATIONS[operationName] ?? MUTATION_POLICIES[operationName] ?? UNSAFE_MUTATION;
}

export { DURABLE_OUTBOX, REFUSAL_RETRY_ONLY, SAFE_MUTATION, UNSAFE_MUTATION };
