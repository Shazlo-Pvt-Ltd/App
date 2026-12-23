/**
 * Decodes Core's errors into one typed shape (architecture section 10).
 *
 * Core puts the code in `extensions.code` and every detail in `extensions.extra`
 * (`shazlo/core/exceptions.py`). It does not map codes to HTTP statuses, so an error can arrive
 * in a 200 body or a non-2xx body; both are decoded here. Nothing in this file knows about
 * Apollo: the link chain adapts Apollo's error classes to these plain shapes.
 */

/** Codes the app reacts to. Anything else is kept as a string and treated as unexpected. */
export const KNOWN_CODES = [
  // auth and session
  'unauthenticated',
  'signup_required',
  'sign_in_stale',
  'email_not_verified',
  'verification_required',
  'consent_required',
  'consent_outdated',
  'age_below_minimum',
  'already_signed_up',
  'email_taken',
  'phone_taken',
  'account_exists',
  'invalid_phone',
  // infrastructure
  'service_unavailable',
  'rate_limited',
  'validation_error',
  'not_found',
  'batch_too_large',
  // cart, addresses, checkout, orders
  'cart_empty',
  'cart_changed',
  'cart_full',
  'quantity_limit',
  'not_buyable',
  'cannot_add_to_cart',
  'stock_unavailable',
  'not_serviceable',
  'catalog_updating',
  'order_too_large',
  'address_limit_reached',
  'not_cancellable',
  'invalid_transition',
  'online_payments_disabled',
  'payment_unavailable',
  // closets and returns
  'return_not_allowed',
  'not_owner',
  'closet_read_only',
  'closet_limit',
  // only on the unmerged Phase 6 branch today (B10)
  'vendor_not_approved',
  // proposed by B21, not in Core yet
  'idempotency_conflict',
  'attempt_closed',
  'price_changed',
] as const;

export type KnownCode = (typeof KNOWN_CODES)[number];

/** `unauthenticated` reasons verified in `shazlo/auth/identity.py` and callers. */
export type AuthReason =
  'missing' | 'invalid' | 'expired' | 'provider_not_allowed' | 'revoked' | 'no_account' | 'account_deleted';

export type ErrorKind =
  /** Core answered with a business or auth code. */
  | 'core'
  /** No usable response: offline, DNS, timeout, connection reset. */
  | 'network'
  /** A non-2xx response with no GraphQL errors in it (proxy error, 502, 504...). */
  | 'server'
  /** Core answered, but not with anything we recognise (masked "Unexpected error"). */
  | 'unexpected'
  /** Refused locally before sending (for example the signed-in user changed). */
  | 'local';

/** Codes that say "try again later", never "this request is wrong". */
const RETRYABLE_CODES: ReadonlySet<string> = new Set(['rate_limited', 'service_unavailable']);

const MS_PER_SECOND = 1000;

export class AppError extends Error {
  readonly kind: ErrorKind;
  readonly code: string;
  readonly extra: Readonly<Record<string, unknown>>;
  readonly statusCode: number | undefined;

  constructor(params: {
    kind: ErrorKind;
    code: string;
    message: string;
    extra?: Record<string, unknown>;
    statusCode?: number;
  }) {
    super(params.message);
    this.name = 'AppError';
    this.kind = params.kind;
    this.code = params.code;
    this.extra = params.extra ?? {};
    this.statusCode = params.statusCode;
  }

  isKnown(): this is AppError & { code: KnownCode } {
    return (KNOWN_CODES as readonly string[]).includes(this.code);
  }

  /** True for failures where the same request may succeed later. */
  get retryable(): boolean {
    if (this.kind === 'network') return true;
    if (this.kind === 'server') return this.statusCode === undefined || this.statusCode >= 500;
    return this.kind === 'core' && RETRYABLE_CODES.has(this.code);
  }

  /** `unauthenticated` reason, when Core gave one. */
  get authReason(): AuthReason | undefined {
    if (this.code !== 'unauthenticated') return undefined;
    const reason = this.extra.reason;
    return typeof reason === 'string' ? (reason as AuthReason) : undefined;
  }

  /** Core's `extra.retry_after` (seconds) as milliseconds, for `rate_limited`. */
  get retryAfterMs(): number | undefined {
    const seconds = this.extra.retry_after;
    return typeof seconds === 'number' && seconds >= 0 ? seconds * MS_PER_SECOND : undefined;
  }
}

/** The part of a GraphQL error we read. */
export interface GraphQLErrorLike {
  message: string;
  extensions?: Readonly<Record<string, unknown>> | null;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/**
 * Turns the first GraphQL error of a response into an AppError. Core returns one error per
 * failed field and the app sends one operation per request, so the first error decides.
 */
export function decodeGraphQLErrors(errors: readonly GraphQLErrorLike[]): AppError {
  const first = errors[0];
  if (!first) {
    return new AppError({ kind: 'unexpected', code: 'unexpected', message: 'Empty error list' });
  }
  const extensions = asRecord(first.extensions);
  const code = extensions.code;
  if (typeof code !== 'string' || code === '') {
    // Masked server bugs ("Unexpected error") and GraphQL validation errors carry no code.
    return new AppError({ kind: 'unexpected', code: 'unexpected', message: first.message });
  }
  return new AppError({
    kind: 'core',
    code,
    message: first.message,
    extra: asRecord(extensions.extra),
  });
}

/**
 * Decodes a non-2xx response. Core may send its GraphQL errors with HTTP 400 (P0 spike 7
 * records which); a body without GraphQL errors is a transport-level server error.
 */
export function decodeServerResponse(statusCode: number, bodyText: string): AppError {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    parsed = undefined;
  }
  const errors = asRecord(parsed).errors;
  if (Array.isArray(errors) && errors.length > 0) {
    const decoded = decodeGraphQLErrors(errors as GraphQLErrorLike[]);
    return new AppError({
      kind: decoded.kind,
      code: decoded.code,
      message: decoded.message,
      extra: { ...decoded.extra },
      statusCode,
    });
  }
  return new AppError({
    kind: 'server',
    code: `http_${statusCode}`,
    message: `Server responded with ${statusCode}`,
    statusCode,
  });
}

export function networkError(cause: unknown): AppError {
  const message = cause instanceof Error ? cause.message : 'Network request failed';
  return new AppError({ kind: 'network', code: 'network', message });
}

/** The document has no id, so Core's list cannot hold it: written without codegen's `graphql()`. */
export function documentNotListedError(operationName: string): AppError {
  return new AppError({
    kind: 'local',
    code: 'document_not_listed',
    message: `${operationName} is not a persisted document; the request was not sent`,
  });
}

/** The signed-in Firebase user is not the one this client was created for (section 9). */
export function identityChangedError(): AppError {
  return new AppError({
    kind: 'local',
    code: 'identity_changed',
    message: 'The signed-in user changed; the request was not sent',
  });
}
