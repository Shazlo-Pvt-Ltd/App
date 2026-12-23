# 0001: A small application layer between routes and features

- Status: accepted (architecture revision 3.4, 2026-11-15)
- See: `../architecture.md` sections 5 and 6

## Context

Features must not import each other, so the dependency graph stays acyclic and each feature can
be tested alone. Some workflows genuinely span features, though:
- a cart swipe touches feed and cart;
- checkout touches cart, addresses, checkout and orders;
- upgrading a guest touches account and the swipe queue.

Routes alone are the wrong place for multi-step workflows with recovery.

## Decision

`src/application/` holds only:
- `bootstrap.ts`, the composition root: the Apollo client, the stores, injected callbacks;
- `lifecycle.ts`: identity changes, app state and network state;
- `legacyCleanup.ts`;
- three use cases: `recordSwipe`, `completeCheckout`, `upgradeGuestAccount`.

The session (role, uid, status) is a shared module, `src/session/`, that features may read.
Single-feature actions stay as feature hooks.

Dependency rules, enforced by ESLint boundaries:
- The direction is `app → application → features → session → infrastructure → lib`. `ui` is a leaf.
- Features never import another feature or `application`.
- Infrastructure calls back up only through callbacks injected by `bootstrap.ts`.

## Consequences

- No feature cycles.
- Every cross-feature workflow is in one reviewed place.
- A new use case is added only when a workflow truly spans features or owns a lifecycle.

## Rejected

- Routes as the only composition point: they cannot own recovery.
- A use case per button: needless indirection.
- Separate session and sync coordinators: merged into `lifecycle.ts`.
