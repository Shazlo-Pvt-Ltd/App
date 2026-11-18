# 0002: Apollo cache, transport and persistence

- Status: accepted (architecture revision 3.4, 2026-11-15)
- See: `../architecture.md` sections 8 and 10

## Context

Core is GraphQL only. Every Core type except `Cart` has an id.

Facts about Apollo Client 4, read in its source and docs (not yet run on Hermes):
- `RetryLink` retries network failures only.
- An `ErrorLink` retry re-runs only the links after it.
- `SetContextLink` re-runs on every attempt.

`apollo3-cache-persist` supports only Apollo Client 3, and its MMKV wrapper does not fit
react-native-mmkv 4.

## Decision

- **Apollo Client 4** is the only server-state manager, and zustand holds UI state only.
- **One `ApolloClient` per identity.** On any identity change the old client is stopped and
  discarded.
- **Type policies:**
  - `Cart` is a singleton (one cart per user in Core).
  - `orders` and `likedProducts` merge pages by cursor.
  - The feed deck is owned by the feed engine, not by Apollo.
- **Link chain:** requestId → authRecovery → retry → errorsAsFailures → headers → http.
  - The headers link refuses to send if the current Firebase uid differs from the client's
    `expectedUid`.
  - Each operation follows an entry in a policy registry, and CI fails if any mutation lacks one.
  - Idempotency keys are variables created by use cases, never by links.
- **Persistence:** a selective, versioned snapshot of four queries (`Me`, `Cart`, liked page 1,
  orders page 1) in the per-user SQLite database. Tier A only (ADR 0005). It is deleted at sign-out.
- **Authoritative data from the network:** checkout, order detail and payment state are always
  read from the network.
- **Invalidation:** follows the table in architecture section 8.

## Consequences

- Responses for one user can never land in another user's cache.
- Retries are bounded and explicit.
- No dependency on an unmaintained persistence library.

## Rejected

- TanStack Query: hand-written cache updates for every mutation.
- Persisting the whole cache: personal data and stale prices.
- `apollo3-cache-persist`: no Apollo 4 support.
- Relying on RetryLink for GraphQL errors: it never sees them.
