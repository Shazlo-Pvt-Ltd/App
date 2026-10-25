# Customer authentication with Firebase: design (v2, built for scale)

| | |
| --- | --- |
| Status | **Built** in commits `4de8b98`, `9b62b20` and `143451d` (local, not pushed). This document describes what was built; measured results are in section 10.1. Replaces the v1 draft |
| Date | 2026-10-25 |
| Decision record | [ADR 0009](adr/0009-managed-authentication-firebase.md) |
| Scope | Customer app and Core. Android first. Vendor and admin authentication are unchanged |

Facts marked **[docs]** come from official Firebase documentation read on 2026-10-25. **[spike]** means observed in the real project `shazlo-c3712` (web SDK, test phone number). **[verify]** means not confirmed yet and must not be assumed. Numbers marked *target* are goals to prove with a load test, not measurements.

## 1. What changed from v1, and why

v1 worked but had four scale and safety weaknesses:

| v1 weakness | v2 fix |
| --- | --- |
| Every request loaded the user row from Postgres | Identity cached in Redis; Postgres only on a cache miss |
| A deleted or blocked account kept working for up to an hour | A revocation floor in Redis makes revocation instant, with no call to Firebase |
| Token verification described as a thread-pool call | Verification is CPU-only and inline; only key refresh does network I/O, off the request path |
| User lookup through a join on `social_identities` | One indexed column on `users` for the hot path |

## 2. The request path (the part that must scale)

Every authenticated request does this, in order:

```mermaid
flowchart LR
    A[Request with Firebase ID token] --> B[Verify signature and claims<br/>in memory, no I/O]
    B --> C{Redis: revocation floor<br/>token issued before it?}
    C -- yes --> X[401 invalid]
    C -- no --> D{Redis: identity cache<br/>uid to user id, role, active}
    D -- hit --> E[Resolver runs]
    D -- miss --> F[Postgres: one indexed lookup,<br/>then fill the cache] --> E
```

**Per-request budget:** 0 calls to Firebase or Google, 2 Redis reads (one per instance, one after the other today), and 1 Postgres lookup only on a cache miss. Measured: authentication makes **no** Postgres query on a hit and **one** on a miss (section 10.1). *Target:* authentication adds under 3 ms at p95 on a cache hit. **Not yet demonstrated:** 3.7 ms on a slow development machine where one Redis read costs about 1 ms; it must be re-measured on Linux (section 10.1).

Why this scales:

- **Stateless.** No server sessions, so any Core instance can serve any request; adding instances adds capacity.
- **Independent of Firebase's quotas.** Verification uses cached public keys **[docs]**. Firebase is contacted only when a person signs in or when the app's SDK refreshes its token, which the phone does against Google, not against Core.
- **Postgres is protected.** A hot user costs one query per cache lifetime, not one per request.

## 3. Components

| Component | Responsibility | Notes |
| --- | --- | --- |
| `IdentityVerifier` (interface) | `verify(token) -> VerifiedIdentity(uid, provider, phone, email, email_verified, auth_time, issued_at)` | The only module that knows Firebase. Swapping providers means replacing this one implementation |
| Firebase verifier | Checks RS256 signature, `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, allowed provider **[docs]** | CPU only; keys come from the key cache |
| Key cache | Holds Google's public keys, refreshed by `Cache-Control` max-age **[docs]** | Per process. A background refresh keeps keys warm so no request waits on Google. One refresh at a time per process (no stampede). An unknown `kid` triggers at most one refetch per 30 s. If refresh fails, stale keys are used up to a hard limit (6 h), then verification fails closed |
| Identity resolver | uid to `(user_id, role, is_active)` | Redis cache (see section 5), Postgres on miss |
| Revocation floor | `auth:floor:{uid} = minimum token issue time` | Stored in `redis-state` (never evicted). A token issued before the floor is refused. TTL slightly over the token lifetime (3700 s) |
| Request context | Builds `AuthContext(identity, error)` per request; never raises, so public fields work with a bad token | Replaces the current JWT context |
| Rate limiter | Redis counters (the `core.rate_limit` module already written) | Applied to `startSession`, `completeSignUp`, `accountDelete` |
| Background jobs (Celery) | Delete the Firebase user, reconcile deletions, clean up old guests | Retries with backoff; needs the worker introduced in Phase 2 |

## 4. Flows

### 4.1 First launch as a guest

```mermaid
sequenceDiagram
    participant App
    participant FB as Firebase
    participant Core
    App->>FB: signInAnonymously()
    FB-->>App: uid, ID token (provider anonymous) [spike]
    App->>Core: startSession  (Bearer ID token)
    Core->>Core: verify token (in memory)
    Core->>Core: upsert user by external_auth_id (one atomic statement)
    Core-->>App: me { role: guest }
```

`startSession` is an **idempotent upsert** (`get_or_create` on the unique `external_auth_id`), so two simultaneous calls for one uid create one user and never fail. It is the only operation that creates users, and it is rate limited.

### 4.2 Upgrade by phone or Google (sign up)

```mermaid
sequenceDiagram
    participant App
    participant FB as Firebase
    participant Core
    App->>FB: link phone (OTP) or Google credential to the SAME user
    FB-->>App: same uid, provider phone or google.com, verified phone/email [spike]
    App->>Core: completeSignUp(termsVersion, privacyVersion)  (fresh ID token)
    Core->>Core: verify, require provider not anonymous, auth_time recent, user is a guest
    Core->>Core: set phone/email from the token, is_guest=false, record consents
    Core->>Core: delete the identity cache entry for this uid
    Core-->>App: me { role: customer }
```

The same uid means the same Core user: swipes, cart and closets carry over with no merge step.

### 4.3 Returning user on a new phone

The new install starts as a fresh guest B. Signing in with the phone or Google credential returns the **original uid A** (linking is refused) **[spike]**. The app calls `startSession` with A's token and gets A's account. **Guest B is discarded** (decision 1) and removed by the cleanup job.

### 4.4 Logout and account deletion

Logout is client-side: sign out of Firebase and Google, call `deviceUnregister`. Core holds no session.

```mermaid
sequenceDiagram
    participant App
    participant Core
    participant Redis
    participant Job as Celery job
    participant FB as Firebase Admin API
    App->>Core: accountDelete  (fresh ID token)
    Core->>Core: one transaction: anonymise user, delete addresses and devices, mark deleted
    Core->>Redis: set revocation floor for the uid, drop the identity cache entry
    Core->>Job: enqueue deleteFirebaseUser(uid) after commit
    Core-->>App: ok
    Job->>FB: delete user (retry with backoff)
    Job->>Core: clear external_auth_id on success
```

**Today there is no background worker** (Celery arrives with Phase 2), so the "Celery job" in the diagram is the command `manage.py finish_firebase_deletions`: the deletion is recorded as pending, and that command, run from a scheduler every few minutes, deletes the Firebase user and clears `external_auth_id`. It is safe to run repeatedly. Until it runs, someone who deletes their account and signs up again with the same phone is told the account was deleted, because Firebase still maps that phone to the old id.

The floor and the inactive row make the old token useless **immediately**. The row keeps `external_auth_id` until Firebase confirms the deletion, so `deleted_at IS NOT NULL AND external_auth_id IS NOT NULL` is the "deletion pending" marker. A nightly sweep re-enqueues any that remain (covers a lost job or Redis loss).

## 5. Caching and invalidation

| Key | Instance | Value | Lifetime | Invalidated when |
| --- | --- | --- | --- | --- |
| `auth:id:{uid}` | `redis-cache` (evictable, rebuildable) | user id, role, active flag | 300 s (proposal) | `completeSignUp`, `accountDelete`, any admin block or role change |
| `auth:floor:{uid}` | `redis-state` (no eviction) | earliest acceptable token issue time | 3700 s | Expires on its own after the longest-lived token is gone |

Rules: the cache only ever holds data rebuildable from Postgres; a miss is correct, just slower. The floor lives in the no-eviction instance because losing it would silently re-accept a revoked token. If Redis is unreachable, the identity lookup falls back to Postgres. The floor check **fails closed for sensitive operations** (`completeSignUp`, `accountDelete`, anything touching money later) and **fails open with an error log for ordinary reads**, so a Redis outage degrades protection without taking the app down.

Roles stay in the database and the cache, **not in Firebase custom claims**: claims only update when the phone refreshes its token (up to an hour) and have a size limit **[verify]**.

## 6. Data model changes

| Change | Detail |
| --- | --- |
| `users.external_auth_id` | New. Varchar, the Firebase uid. **Unique where not null** (partial unique index, the hot-path lookup). Null after a completed deletion |
| `social_identities` | Not used for Firebase (Google and phone are providers inside Firebase, not Core concerns). Table kept only if a second identity provider ever appears: decision 12 |
| `users.phone`, `users.email` | Only ever set from a verified token; existing E.164, unique-when-set and case-insensitive unique constraints stay |
| `users.password` | Unusable for every user |
| `consents` | Stays; written by `completeSignUp` |
| `refresh_tokens` | Dropped (a new migration; it was never pushed) |
| Guest cleanup | Existing index `user_guest_created_idx (is_guest, created_at)`; daily job deletes guests older than 60 days, in batches of 1,000 so it never holds long locks |

## 7. GraphQL contract

Authentication: `Authorization: Bearer <Firebase ID token>`. Errors: `extensions { code, extra }`.

| Operation | Needs | Behaviour |
| --- | --- | --- |
| `startSession: Me!` (mutation) | any valid token | Idempotent upsert; returns the user |
| `completeSignUp(input: {termsVersion, privacyVersion, firstName}): Me!` | guest, provider not `anonymous`, `auth_time` within 5 minutes | Guest to customer |
| `me: Me!` | signed in | Read only; never creates |
| `accountDelete: Boolean!` | signed in, `auth_time` within 5 minutes | Section 4.4 |
| `deviceRegister`, `deviceUnregister`, `addresses`, `addressSave`, `addressDelete` | as today | Unchanged apart from where the identity comes from |

Removed: `guestStart`, `signUp`, `login`, `refreshToken`, `logout`, `logoutAll`. Deferred: `mergeGuest`.

| Code | `extra.reason` | When |
| --- | --- | --- |
| `unauthenticated` | `missing`, `expired`, `invalid` | No token, expired, bad signature or claims. `expired` tells the app to refresh the Firebase token and retry once |
| `unauthenticated` | `provider_not_allowed`, `no_account`, `account_deleted`, `revoked` | Provider outside the allowlist; valid token but `startSession` not yet called; deleted account; token issued before the revocation floor |
| `sign_in_stale` | | A sensitive call with an old `auth_time` |
| `signup_required` | | A guest called a customer-only field |
| `already_signed_up`, `consent_required` | | `completeSignUp` misuse |
| `rate_limited` | `retry_after` | Over a limit |

## 8. Capacity, limits and cost

**Firebase limits that matter at scale [docs]:** phone-verification SMS is billed per message on the Blaze plan with no free SMS quota. **Standard Firebase Authentication caps SMS at 3,000 per day per project; Firebase Authentication with Identity Platform lists no cap.** User sign-ins are capped at 1,600 per minute, and SMS at 50 per minute and 500 per hour per IP. Test phone numbers (up to 10) use no SMS or quota.

**Scale plan:**

1. Development and the first closed testers: standard Firebase Authentication with test numbers; no real SMS.
2. **Before any public launch or marketing push: upgrade to Identity Platform** (removes the daily SMS cap), set the budget alert, and decide on App Check enforcement.
3. Promote Google sign-in as the default path: it sends no SMS and costs nothing per login.
4. Core capacity scales by adding stateless instances; the shared parts are Redis (identity cache, floor, limits) and Postgres (indexed lookups, cache-miss only).

**[verify]:** India price per SMS (the Identity Platform pricing page could not be read in full), the Identity Platform upgrade steps and any minimum, whether anonymous users count toward the 50,000 monthly-active-user free tier, and how long Firebase keeps anonymous accounts.

## 9. Threats and controls

| Threat | Control |
| --- | --- |
| Token theft or replay | One-hour lifetime, TLS; the revocation floor kills a token the moment we know; sensitive calls need a fresh `auth_time` |
| Forged or tampered token | Signature, issuer, audience and provider checks; RS256 only; `alg: none` and unknown `kid` rejected (tested) |
| SMS pumping | India-only SMS region, App Check, Identity Platform SMS protections **[verify]**, billing alert, per-IP limits |
| Anonymous-account flooding (anyone can mint Firebase anonymous users) | `startSession` is the only creator and is rate limited per IP and per uid; App Check blocks non-genuine apps; guest cleanup after 60 days. Lazy guest rows are a later option if this still bites |
| Account enumeration | No password or lookup endpoint exists; existence is only revealed inside Firebase's own flows |
| Recycled phone number | Accepted risk (decision 3); sensitive changes need a fresh sign-in |
| Redis loss | Cache rebuilds from Postgres; floor loss only affects tokens revoked within the last hour, and the inactive-user check still blocks deleted accounts; sensitive operations fail closed |
| Firebase outage | Existing tokens verify from cached keys; new sign-ins and refresh fail; the app shows a retryable error |
| Deletion mismatch | Core commits first; retried job; nightly reconciliation of the pending marker |
| Cross-service confusion | Vendor tokens use audience `vendor` and a different key; the vendor service never accepts a Firebase customer token |
| Privilege escalation through claims | Roles come from Core's database, never from token claims |

## 10. Test plan

Backend tests use a **fake key source** and locally minted RS256 tokens; no network.

- **Verifier:** wrong audience, wrong issuer, expired, `iat` or `auth_time` in the future, empty `sub`, tampered payload, `alg: none`, HS256 signed with the public key, unknown `kid`, disallowed provider, missing claims.
- **Key cache:** respects max-age, refetches once on unknown `kid`, limits refetches, single-flight refresh, serves stale keys up to the hard limit then fails closed.
- **Identity resolver:** cache hit avoids Postgres (assert query count), miss fills the cache, invalidation on sign-up and deletion, Redis down falls back to Postgres.
- **Revocation floor:** token issued before the floor refused; after the floor accepted; fail-closed on sensitive operations when Redis is down.
- **startSession:** one user for repeated and for concurrent calls (thread test); `me` never creates.
- **completeSignUp:** every allowed and refused path, phone and email taken only from the token.
- **Deletion:** immediate lockout, Firebase delete retried, pending marker and sweep.
- **Authorization:** guest blocked from customer fields; someone else's object returns 404.
- **Contract:** `schema.graphql` drift check.
- **Load test:** `shazlo-server/loadtest/auth_load.py` (Python, because k6 is not installed): seeds users, starts the real server, measures the authenticated read path, the Postgres transactions per request and the authentication step alone. Results and what they do and do not show are in section 10.1.
- **End to end (manual, Android, test number):** guest start, phone link keeps the Core user id, Google link, returning user, logout, delete.

## 10.1 Measured baseline (2026-10-25)

Run with `uv run python loadtest/auth_load.py --users 2000 --seconds 8 --levels 1,8`. **Environment:** one Windows laptop running everything at once (the load generator, one uvicorn worker, Postgres and two Redis instances in Docker Desktop), with antivirus active. It is a development machine: **absolute speeds here are not capacity numbers.** The script measures the machine's own floor and prints it beside the results.

**1. Database work per request (exact; does not depend on the machine).** Counted from Postgres's own transaction counter after it settles.

| Request | Postgres transactions per request |
| --- | --- |
| Public field, no token | 0.00 |
| `me`, identity cached | **1.00** (loading the user's row; authentication itself adds nothing) |
| `me`, cache empty | **2.01** (the same row plus the one lookup that fills the cache) |
| `startSession`, existing user | 1.00 |

This confirms the central design claim: with the identity cached, authentication does not touch Postgres, and a miss costs exactly one lookup.

**2. Authentication alone, in-process (no HTTP, GraphQL or row load), identity cached.**

| Concurrent callers | Calls/s | p50 | p95 | p99 |
| --- | --- | --- | --- | --- |
| 1 | 409 | 2.26 ms | 3.74 ms | 5.05 ms |
| 16 | 898 | 16.99 ms | 26.36 ms | 34.94 ms |

**Where one call's time goes** (each part timed on its own, average of 3,000 calls):

| Part | Time |
| --- | --- |
| Verify the token (RSA signature and claim checks) | 0.33 ms |
| Read the revocation marker (`redis-state`) | 0.92 ms |
| Read the identity cache (`redis-cache`) | 1.00 ms |
| Thread hop (`sync_to_async`) | 0.24 ms |
| Sum | 2.49 ms |

Token verification is cheap. **The two Redis round trips dominate**, and on this machine one costs about 1 ms because Redis runs inside Docker Desktop on Windows. On a Linux host with Redis on the same network a read is typically a fraction of a millisecond, so the same call is expected to take around 1 ms, but that must be measured, not assumed.

**3. Through the real server (one worker).** Zero errors in every step.

| Scenario | Clients | Req/s | p50 | p95 |
| --- | --- | --- | --- | --- |
| Machine floor: bare server, no Django | 1 | 104 | 9.1 ms | 12.4 ms |
| Machine floor: bare server, no Django | 8 | 67 | 71.2 ms | 95.8 ms |
| `GET /healthz` | 1 | 80 | 11.8 ms | 19.0 ms |
| Public field, no token | 1 | 70 | 13.6 ms | 17.2 ms |
| `me`, identity cached | 1 | 49 | 19.5 ms | 24.5 ms |
| `me`, cache empty | 1 | 40 | 23.9 ms | 27.9 ms |
| `startSession`, existing user | 1 | 24 | 40.8 ms | 61.1 ms |

A server that does nothing at all manages about 100 requests per second here, and every scenario degrades similarly at 8 clients, so these figures describe the machine and the load generator, not Core. What they do show is the ordering: each step up (GraphQL, then authentication and a row, then a cache miss) adds a few milliseconds. An earlier attempt at 32 clients made this machine collapse (p95 above 1.5 s even for the bare server), so it was dropped.

**What this does and does not prove**

- Proven: authentication needs no Postgres query when the identity is cached, and exactly one when it is not; token verification itself is about a third of a millisecond; nothing errors under concurrent load.
- Not proven: the "under 3 ms p95" target (3.74 ms here, dominated by Redis round trips on a slow setup) and any capacity figure. Run the same script on a Linux host to settle both.
- Possible improvements, with their expected gain, for a decision once real numbers exist: (a) read the revocation marker and the identity entry in **one** round trip by keeping both in `redis-state` (saves one Redis round trip per request, but puts small time-limited cache entries in the no-eviction instance); (b) remember recently verified tokens in memory until they expire (saves about 0.3 ms of verification, still checking the revocation marker on every request); (c) neither, if the Linux numbers already meet the target.

## 11. Reconstruction plan

What happens to the code written so far (all on the local branch `core/jwt`, never pushed):

| Keep | Change | Remove |
| --- | --- | --- |
| User tables and constraints; addresses, devices, consents and their services and GraphQL; permission classes and `Me`; error masking and `ApplicationError.extensions`; `core/rate_limit.py` mechanism | `auth/context.py` (Firebase identity instead of JWT claims); `users` model (`external_auth_id`); account deletion (adds the Firebase delete and the floor); GraphQL surface (`startSession`, `completeSignUp`); rate limits applied to the new operations | `auth/jwt.py` and `JWT_*` settings; `RefreshToken` model (dropped by migration); `issue_token_pair`, `guest_start`, `sign_up`, `login`, `token_refresh`, `logout`, `logout_all`; pbkdf2 hasher setting; email and phone login selectors; the old auth tests and mutations |

Slices, each written, tested, shown to you line by line, and committed locally only on your word:

1. **R1** Firebase settings, `IdentityVerifier`, verifier, key cache, fake key source and the verifier tests.
2. **R2** Model: `external_auth_id` with the partial unique index; drop `refresh_tokens`.
3. **R3** Identity resolver, Redis cache, revocation floor, new request context; permissions adapted.
4. **R4** `startSession` and `completeSignUp` (services, GraphQL, tests).
5. **R5** `accountDelete`: anonymise, floor, Firebase delete job, pending-deletion sweep.
6. **R6** Rate limits applied (finishing the work already written), App Check settings notes.
7. **R7** Remove the old token and password code and tests; regenerate `schema.graphql`.
8. **R8** Load test on the request path; update the architecture, API and build-plan docs and PDFs; reshape the GitHub issues (with your approval).

## 12. Decisions

**Carried over from v1 (you chose "all recommended"):** discard the new guest's data for a returning user; guest cleanup at 60 days; accept the recycled-number risk; phone entered at checkout and not proven by OTP; no phone-plus-Google linking in the first release; 5-minute fresh sign-in window; App Check monitored first; `startSession` instead of lazy creation; delete the old token code outright; confirm the Android "phone in use" error name later.

**New in v2, need your decision (recommendation first):**

| # | Question | Recommendation | Alternative |
| --- | --- | --- | --- |
| 11 | Identity cache lifetime | **300 seconds** | 60 s (fresher roles) or 900 s (less database load) |
| 12 | Drop the `social_identities` table, since Firebase is the only provider? | **Keep it unused for now**, drop later if never needed | Drop now (cleaner) |
| 13 | Role: Firebase custom claims or Core cache? | **Core database plus cache** | Custom claims (no Redis lookup, but up to an hour of staleness) |
| 14 | When to upgrade to Identity Platform | **Before any public launch** | Immediately, to test its features early |
| 15 | Rename the branch `core/jwt` | **Yes, to `core/firebase-auth`** (local only, nothing pushed) | Keep the name |
| 16 | Floor and cache behaviour when Redis is down | **Sensitive operations fail closed, reads fail open with an error log** | Fail closed everywhere (safer, less available) |
