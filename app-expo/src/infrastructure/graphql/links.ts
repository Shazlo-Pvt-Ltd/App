/**
 * The GraphQL link chain (architecture section 10). Requests flow top to bottom:
 *
 *   requestId → authRecovery → retry → errorsAsFailures → headers → persistedQuery → http
 *
 * Why this order (verified in Apollo Client 4's source):
 * - An ErrorLink retry re-runs only the links after it, and RetryLink re-subscribes the links
 *   after it. So `requestId` (top) runs once per logical operation and `headers` (bottom)
 *   runs on every attempt, reading a fresh token each time.
 * - RetryLink never sees GraphQL errors inside a response, so `errorsAsFailures` turns the
 *   retryable ones (rate_limited, service_unavailable) into failures it can see.
 */
import { ApolloLink, type FetchResult } from '@apollo/client';
import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { SetContextLink } from '@apollo/client/link/context';
import { ErrorLink } from '@apollo/client/link/error';
import { PersistedQueryLink } from '@apollo/client/link/persisted-queries';
import { RetryLink } from '@apollo/client/link/retry';
import { Kind, type DocumentNode } from 'graphql';
import { from, map, switchMap } from 'rxjs';

import { fullJitterDelayMs, retryAfterDelayMs } from '../../lib/backoff';
import { toAppError } from './apolloErrors';
import { type AuthReason, decodeGraphQLErrors, documentNotListedError, identityChangedError } from './errors';
import { policyFor, type OperationType } from './operationPolicies';

const RETRY_BASE_MS = 500;
const RETRY_CAP_MS = 8_000;
/** No single wait, including a server's retry_after, is longer than this. */
const MAX_WAIT_MS = 30_000;

/** What the link chain needs from the auth layer. Injected by bootstrap (no upward import). */
export interface AuthPort {
  /** The Firebase uid signed in right now, or null. */
  currentUid(): string | null;
  /** The current ID token; refreshes it when Firebase decides it is close to expiry. */
  getIdToken(): Promise<string | null>;
  /** Forces a refresh. Callers share one refresh when several requests fail together. */
  refreshIdToken(): Promise<void>;
  /** An App Check token, or null when unavailable (never blocks the request). */
  getAppCheckToken(): Promise<string | null>;
}

export interface SessionCallbacks {
  /** Runs `startSession` for the current uid (Core answered `no_account`). */
  ensureSession(): Promise<void>;
  /** Core refused the identity for good (`revoked`, `account_deleted`); start `leaving`. */
  onSignedOut(reason: AuthReason): void;
}

interface ChainContext {
  requestId?: string;
  /** Set on the `startSession` that `ensureSession` sends, so it cannot recurse. */
  skipAuthRecovery?: boolean;
  headers?: Record<string, string>;
}

/** Runs once per logical operation: every retrying link sits below it. */
export function requestIdLink(newId: () => string): ApolloLink {
  return new SetContextLink(() => ({ requestId: newId() }));
}

/**
 * At most one recovery per operation: Apollo does not pass a retried request's errors back
 * through the ErrorLink that retried it (verified in its source and pinned by the tests).
 */
export function authRecoveryLink(auth: AuthPort, session: SessionCallbacks): ApolloLink {
  return new ErrorLink(({ error, operation, forward }) => {
    const appError = toAppError(error);
    if (appError.code !== 'unauthenticated') return;
    const context = operation.getContext() as ChainContext;

    switch (appError.authReason) {
      case 'expired':
        return from(auth.refreshIdToken()).pipe(switchMap(() => forward(operation)));
      case 'no_account':
        if (context.skipAuthRecovery) return;
        return from(session.ensureSession()).pipe(switchMap(() => forward(operation)));
      case 'revoked':
      case 'account_deleted':
        session.onSignedOut(appError.authReason);
        return;
      default:
        return;
    }
  });
}

export function retryLink(random: () => number = Math.random): ApolloLink {
  return new RetryLink({
    attempts: (attempt, operation, error) => {
      const appError = toAppError(error);
      if (!appError.retryable) return false;
      const policy = policyFor(operation.operationName ?? '', operation.operationType as OperationType);
      if (attempt >= policy.maxAttempts) return false;
      // Core refused before doing any work (rate limit, unavailable): safe to resend for any
      // operation within its attempt budget. Otherwise the outcome is unknown, and only
      // operations Core makes safe to repeat may be resent.
      return appError.kind === 'core' || policy.unknownOutcomeRetry;
    },
    delay: (attempt, _operation, error) => {
      const appError = toAppError(error);
      const hinted = appError.retryAfterMs;
      if (hinted !== undefined) return retryAfterDelayMs(hinted, MAX_WAIT_MS, random);
      return fullJitterDelayMs(attempt, { baseMs: RETRY_BASE_MS, capMs: RETRY_CAP_MS, random });
    },
  });
}

/** Lets RetryLink see GraphQL errors that mean "try again later". */
export function errorsAsFailuresLink(): ApolloLink {
  return new ApolloLink((operation, forward) =>
    forward(operation).pipe(
      map((result: FetchResult) => {
        if (result.errors && result.errors.length > 0 && decodeGraphQLErrors(result.errors).retryable) {
          throw new CombinedGraphQLErrors(result);
        }
        return result;
      }),
    ),
  );
}

export function headersLink(auth: AuthPort, expectedUid: string | null, appVersion: string): ApolloLink {
  return new SetContextLink(async (prev) => {
    const context = prev as ChainContext;
    // One client per identity (section 9): never send this client's request as someone else.
    if (expectedUid !== null && auth.currentUid() !== expectedUid) {
      throw identityChangedError();
    }
    const [token, appCheck] = await Promise.all([auth.getIdToken(), auth.getAppCheckToken()]);
    const headers: Record<string, string> = { ...context.headers, 'X-App-Version': appVersion };
    if (context.requestId) headers['X-Request-Id'] = context.requestId;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (appCheck) headers['X-Firebase-AppCheck'] = appCheck;
    return { headers };
  });
}

/** The id codegen gave the document: the sha256 of the text in `gql/persisted-documents.json`. */
function documentId(document: DocumentNode): string {
  const id = (document as { __meta__?: { hash?: string } }).__meta__?.hash;
  if (id) return id;
  const operation = document.definitions.find((part) => part.kind === Kind.OPERATION_DEFINITION);
  throw documentNotListedError(operation?.name?.value ?? 'An unnamed operation');
}

/**
 * Sends each document's id instead of its text (ADR 0011). Apollo's link would by default send the
 * text after a miss, or give up on ids; Core refuses text in production, so neither can help here
 * and both are off. A miss means this release's list was not deployed to Core first.
 */
export function persistedQueryLink(): ApolloLink {
  return new PersistedQueryLink({ generateHash: documentId, disable: () => false, retry: () => false });
}
