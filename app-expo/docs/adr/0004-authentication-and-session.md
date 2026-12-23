# 0004: Authentication and session ownership

- Status: accepted (architecture revision 3.4, 2026-11-15)
- See: `../architecture.md` section 9; Core ADR `docs/adr/0009-managed-authentication-firebase.md`

## Context

Core verifies Firebase ID tokens and takes the role from its own database. ADR 0009 requires App
Check with Play Integrity, which is native only.

A guest can only swipe: cart, addresses and orders require a customer. A returning user's guest
data is abandoned, with no merge.

## Decision

- **Credentials:** React Native Firebase (`app`, `auth`, `app-check`) plus native Google sign-in
  own credentials and token refresh. The app stores no token.
- **Role:** `Me.role` from Core is the authority. The client's view of it is a UI hint only.
- **Session states:** `initializing`, `unauthenticated`, `guest`, `upgrading`, `customer`,
  `leaving`, `error`.
- **Identity changes** (sign-out, account switch, deletion, revocation) follow the exact
  sequences in architecture section 9:
  - flush swipes only with the owner's token, before any sign-in as someone else;
  - stop the flusher and the Apollo client;
  - delete the snapshot;
  - close the database;
  - then open the new identity's database and client.
- **Token errors:**
  - `expired`: one single-flight refresh, then one retry.
  - `no_account`: `startSession`, then one retry.
  - `revoked` / `account_deleted`: enter `leaving`.

## Consequences

- One owner of credentials.
- No stale token copies.
- No cross-account leakage through cache, database or queued events.

## Rejected

- The Firebase JS SDK: no Play Integrity App Check.
- A SecureStore copy of the token: it goes stale.
- Inferring the role from token claims: Core does not put it there.
