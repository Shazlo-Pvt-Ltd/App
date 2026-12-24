/**
 * Builds an Apollo client for one identity (architecture sections 8–10).
 * A new client, with a new cache, is created whenever the signed-in identity changes, and the
 * old one is stopped, so no response for one user can be written into another user's cache.
 */
import { ApolloClient, ApolloLink, HttpLink } from '@apollo/client';

import { createCache } from './cache';
import {
  authRecoveryLink,
  errorsAsFailuresLink,
  headersLink,
  persistedQueryLink,
  requestIdLink,
  retryLink,
  type AuthPort,
  type SessionCallbacks,
} from './links';

export interface ClientOptions {
  /** Core's GraphQL endpoint, e.g. `https://api.shazlo.store/graphql`. */
  uri: string;
  /** The Firebase uid this client serves; null only before any identity exists. */
  expectedUid: string | null;
  appVersion: string;
  auth: AuthPort;
  session: SessionCallbacks;
  newRequestId: () => string;
  /** Send document ids, not text (`env().persistedQueries`). */
  persistedQueries: boolean;
  /** Injected for tests; production passes the platform fetch. */
  fetch?: typeof fetch;
  /** Injected for tests so retry delays are deterministic; defaults to Math.random. */
  random?: () => number;
}

export function createApolloClient(options: ClientOptions): ApolloClient {
  const link = ApolloLink.from([
    requestIdLink(options.newRequestId),
    authRecoveryLink(options.auth, options.session),
    retryLink(options.random),
    errorsAsFailuresLink(),
    headersLink(options.auth, options.expectedUid, options.appVersion),
    ...(options.persistedQueries ? [persistedQueryLink()] : []),
    new HttpLink({ uri: options.uri, fetch: options.fetch }),
  ]);
  return new ApolloClient({ link, cache: createCache() });
}
