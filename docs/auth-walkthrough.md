# Authentication walkthrough: a beginner's guide to how sign-in works in Core

Who this is for: someone new to GraphQL who wants to understand `shazlo-server/shazlo/auth/` by following real examples. It explains the ideas first, then one request at a time, then which file does what. The deeper design reasons are in [auth-firebase-design.md](auth-firebase-design.md) and [ADR 0009](adr/0009-managed-authentication-firebase.md); this guide is the "how does it actually work" companion.

Contents:

1. [How to learn this code](#1-how-to-learn-this-code)
2. [GraphQL in ten minutes](#2-graphql-in-ten-minutes)
3. [How Strawberry turns that into Python](#3-how-strawberry-turns-that-into-python)
4. [The cast](#4-the-cast)
5. [The stories: what happens when...](#5-the-stories)
6. [One request through the code, step by step](#6-one-request-through-the-code)
7. [Errors the app can see](#7-errors-the-app-can-see)
8. [File map and reading order](#8-file-map-and-reading-order)
9. [Hands-on exercises](#9-hands-on-exercises)
10. [Glossary](#10-glossary)

---

## 1. How to learn this code

Reading auth code top to bottom is the hardest way. This order works better:

1. **Read section 2 of this guide** (GraphQL basics). Ten minutes.
2. **See real requests.** Run the Postman collection in `shazlo-server/postman/` and look at the raw request and response of each call. Seeing the JSON makes the code obvious.
3. **Click around GraphiQL.** With the server running (`DJANGO_DEBUG=true`), open `http://localhost:8000/graphql` in a browser. The left side is where you type a query; the Docs panel lists every field Core offers. Try `{ publicConfig { signInMethods } }`.
4. **Follow one request** using section 6, opening each file as you go.
5. **Read the tests last, as examples.** `shazlo/auth/tests/test_graphql_auth.py` reads like a list of stories: "the first launch creates a guest", "a returning email customer on a new phone gets their account back".
6. **Change something and watch it break.** Section 9 has small experiments. Nothing teaches like seeing a test fail.

If you only have an hour: sections 2, 5 and 6, then the Postman run.

---

## 2. GraphQL in ten minutes

### REST versus GraphQL

In REST there are many URLs, one per thing: `GET /users/42`, `POST /addresses`. In GraphQL there is **one URL, `/graphql`**, and you send a *description of what you want* in the body.

```
POST /graphql
Authorization: Bearer <token>
Content-Type: application/json

{ "query": "{ me { id role } }" }
```

### Two kinds of operation

| Kind | Meaning | Like in REST | Example in Core |
| --- | --- | --- | --- |
| **query** | Read data. Should change nothing | `GET` | `me`, `addresses`, `publicConfig`, `serviceability` |
| **mutation** | Change data | `POST`, `PUT`, `DELETE` | `startSession`, `completeSignUp`, `accountDelete`, `addressSave` |

### Fields: you pick what you get back

Each operation returns a **type**, and you list the **fields** you want:

```graphql
{ me { id role email } }
```

```json
{ "data": { "me": { "id": "7f3a...", "role": "GUEST", "email": null } } }
```

If you ask for only `id`, you only get `id`. The app never receives more than it asked for. The list of every type and field is the **schema**, committed as `shazlo-server/schema.graphql`. Read it once: it is short and is the best map of the API.

### Arguments and variables

An operation can take arguments. A mutation:

```graphql
mutation ($input: CompleteSignUpInput!) {
  completeSignUp(input: $input) { id role email }
}
```

with the values sent separately as `variables`:

```json
{
  "query": "mutation ($input: CompleteSignUpInput!) { completeSignUp(input: $input) { id role } }",
  "variables": { "input": { "termsVersion": "2026-10", "privacyVersion": "2026-10" } }
}
```

`$input` is a placeholder; `CompleteSignUpInput!` is its type; the `!` means "required". Sending values as `variables` and not pasting them into the query text is safer and is what every client library does.

### Errors do not use HTTP error codes

This surprises most people. A failed GraphQL call usually still answers **HTTP 200**. Success or failure is in the JSON:

```json
{
  "data": null,
  "errors": [{
    "message": "Invalid or expired token",
    "extensions": { "code": "unauthenticated", "extra": { "code": "unauthenticated", "reason": "expired" } }
  }]
}
```

The machine-readable part is `extensions`. In Core, `extensions.code` says what kind of problem it is, and `extensions.extra.reason` says exactly why, so the app can decide what to do. When debugging in Postman, always look for `errors`, not the HTTP status.

### Several things in one request

One request can contain several fields:

```graphql
{ me { id role } addresses { id pincode } }
```

GraphQL runs these fields **at the same time**. This matters for auth: Core must not check the token twice just because two fields were asked for. Section 6 shows how that is avoided.

---

## 3. How Strawberry turns that into Python

Core uses a library called **Strawberry**. You describe the schema with ordinary Python classes and decorators:

```python
@strawberry.type                      # a GraphQL type
class PublicConfig:
    sign_in_methods: list[SignInMethod]   # becomes the field `signInMethods`

@strawberry.type
class AuthQuery:                      # holds query fields
    @strawberry.field                 # a field anyone can call
    def public_config(self) -> PublicConfig: ...

    @strawberry.field(permission_classes=[IsAuthenticated])   # a field that needs a sign-in
    async def me(self, info: Info) -> Me: ...
```

The vocabulary to learn:

| Word | Meaning |
| --- | --- |
| **type / field** | A shape of data, and one piece of it. `@strawberry.type`, `@strawberry.field` |
| **resolver** | The Python function behind a field. It runs when the field is asked for. `me()` is the resolver of the `me` field |
| **info** | An object Strawberry passes to every resolver. `info.context` holds things about the current request |
| **context** | Built once per HTTP request. In Core it holds the request, the response and `auth` (the caller's token). Built in `api/views.py` |
| **permission class** | A guard placed on a field. Strawberry runs it before the resolver. `IsAuthenticated` is one |
| **snake_case becomes camelCase** | Python `sign_in_methods` is `signInMethods` in GraphQL. Strawberry converts it |
| **merge_types** | Each app (auth, users...) defines its own `Query`/`Mutation` pieces. `api/schema.py` glues them into one |

**The key point for auth:** the *resolver* is where a field's work happens, but the *permission class* decides, before the resolver, whether the caller may run it. Core's resolvers are deliberately thin: they read who is calling, apply a rate limit, call a **service** function, and shape the answer. The rules live in the services (`auth/services.py`, `users/services.py`), which know nothing about GraphQL.

---

## 4. The cast

A cinema with a ticket counter and a door guard:

| Role | Who | Job |
| --- | --- | --- |
| **Ticket counter** | **Firebase** (Google) | Proves who someone is (Google sign-in, email and password) and hands out a **ticket**, the *ID token* |
| **Door guard** | **Core** | Checks the ticket is genuine. Never issues tickets and never sees a password |
| **Guest list** | **Postgres**, table `users` | Core's own record of each person: id, role, email, addresses, orders. **This is the source of truth** for who someone is *in Core* |
| **Sticky notes** | **Redis** | Short-lived notes so the guard rarely opens the big guest list |

The ticket is a **JWT** (a signed piece of text). Google signs it with a private key only Google has. Core has Google's matching public keys, so Core can check the signature itself, without phoning Google. That check is `auth/firebase.py`.

### Two ids, do not mix them up

| Id | Example | Who owns it | Where it lives |
| --- | --- | --- | --- |
| **Firebase uid** | `AbC123...` | Firebase | In the ticket (`sub`) and in `users.external_auth_id` |
| **Core user id** | `7f3a...` (a UUID) | Core | `users.id`; used by every other table and the app |

`users.external_auth_id` is the link between them. Everything else in Core uses the Core user id.

### The two sticky notes in Redis

| Note | Key | Holds | Lasts |
| --- | --- | --- | --- |
| **Identity cache** | `auth:id:{uid}` | `{"user_id": "...", "role": "guest"}` | 5 minutes |
| **Revocation floor** | `auth:floor:{uid}` | A time: "refuse tickets issued before this" | about an hour |

### Roles

- **GUEST**: opened the app, has not signed up. Can browse and swipe.
- **CUSTOMER**: signed up. Can also save addresses and order.

The role always comes from Core's database (or its cached copy), **never from the ticket**. A ticket cannot make anyone a customer.

---

## 5. The stories

The running example is Asha. Short requests are shown so you can paste them into Postman.

### Story 1: first launch (a guest)

1. The app silently asks **Firebase** for an *anonymous* user. Firebase returns a uid (say `AbC123`) and a ticket. No screen, no typing.
2. The app calls Core:

   ```graphql
   mutation { startSession { id role } }
   ```

   with the header `Authorization: Bearer <ticket>`.
3. Core checks the ticket. It looks in Postgres for a user with `external_auth_id = AbC123`. There is none, so **Core creates one**, role GUEST.
4. Answer: `{"data": {"startSession": {"id": "7f3a...", "role": "GUEST"}}}`.

Calling `startSession` again returns the same user: it is *get or create*. Two calls at the same instant still produce exactly one user (the database enforces uniqueness). `startSession` is the **only** place users are created.

### Story 2: signing up with Google

1. Asha taps "Sign in with Google". The app asks Firebase to **link** the Google account to her *existing guest user*. The uid stays `AbC123`; the provider changes from `anonymous` to `google.com`; her email is now inside the ticket.
2. The app calls:

   ```graphql
   mutation ($input: CompleteSignUpInput!) {
     completeSignUp(input: $input) { id role email }
   }
   ```

   ```json
   { "input": { "termsVersion": "2026-10", "privacyVersion": "2026-10", "firstName": "Asha" } }
   ```
3. Core checks, in order (`auth/services.py`, `complete_sign_up`):
   - The caller is not still anonymous, and has a verified phone or email, otherwise `verification_required`.
   - **The email comes from the ticket**, never from what the app typed, so nobody can claim someone else's address.
   - They signed in within the last 5 minutes, otherwise `sign_in_stale`.
   - They accepted the terms and privacy policy (`consent_required`), and are still a guest (`already_signed_up`).
4. Core updates the **same row** to CUSTOMER, stores the email, records the consent, and deletes the cached "guest" note so the new role works at once.

### Story 3: signing up with email and password

An email must be **verified**, or someone could type a stranger's address. So there are more steps:

1. The app links email and password to the guest user. Same uid; provider is now `password`; the ticket says `email_verified: false`.
2. The app asks Firebase to send a verification email. **Firebase** sends it; Core is not involved.
3. Asha taps the link in the email.
4. The app **reloads the user and force-refreshes the ticket**. Reloading alone is not enough: the old ticket still says `false` until it is refreshed. (Proved by the spike on 2026-10-26.) The new ticket says `email_verified: true`.
5. The app asks Asha to type her password again. This counts as a fresh sign-in, so the 5-minute rule passes even though the email detour took longer.
6. The app calls `completeSignUp`. If the email is still unverified, Core answers `email_not_verified`. That check is made **before** the 5-minute check, so the message helps ("verify your email") and does not mislead ("sign in again").

### Story 4: a new phone

1. The new phone first creates a **new guest** (Story 1).
2. Asha signs in with her Google account or email and password.
3. Firebase refuses to *link* an account that already exists (for an email: `auth/email-already-in-use`). The app **signs in** instead, which returns her *original* uid.
4. The app calls `startSession`. Core finds her existing CUSTOMER row. She has her old data.
5. The temporary guest from step 1 is simply abandoned. Nothing is merged. Abandoned guests are cleaned up after 60 days.

### Story 5: every ordinary request

Every call carries the ticket. See section 6 for the exact steps; the short version is: check the signature in memory, check the revocation note, check the identity note, and only if that note is missing, ask Postgres.

### Story 6: deleting the account

1. The app calls `mutation { accountDelete }`.
2. Core first requires a **recent sign-in** (the same 5-minute rule), so an old stolen ticket cannot delete an account.
3. In one database transaction Core **anonymises** the row (name, email, phone wiped).
4. Core writes the **revocation floor**: "refuse tickets issued before now". It also deletes the cached identity. Her old ticket stops working immediately, though Google would still call it valid for up to an hour.
5. Removing her *Firebase* user happens afterwards, by the command `manage.py finish_firebase_deletions`, which retries if it fails. Until it runs, signing up again with the same email says the account was deleted. Running it on a schedule is tracked as a task.

---

## 6. One request through the code

Take `{ me { id role } }` sent with a ticket. Numbers match the diagram below.

```mermaid
sequenceDiagram
    participant App
    participant View as api/views.py
    participant Perm as auth/permissions.py
    participant Ctx as auth/context.py
    participant Sess as auth/session.py
    participant FB as auth/firebase.py
    participant Redis
    participant PG as Postgres
    App->>View: POST /graphql + Authorization header
    View->>Ctx: 1. authenticate_header (only remembers the token, no checking)
    View->>Perm: 2. Strawberry reaches the me field: IsAuthenticated
    Perm->>Ctx: 3. auth.principal()
    Ctx->>Sess: 4. resolve_principal(token)
    Sess->>FB: 5. verify(token): signature, issuer, audience, expiry, provider
    Sess->>Redis: 6. revocation floor, then identity cache
    alt cache hit
        Redis-->>Sess: user id and role
    else miss
        Sess->>PG: 7. find the user by external_auth_id
        Sess->>Redis: save a note for 5 minutes
    end
    Sess-->>Perm: Principal (user id, role)
    Perm-->>View: allowed, now run the me resolver
    View-->>App: {"data": {"me": {...}}}
```

In words, with the file for each step:

1. **`api/views.py` → `get_context`**: builds the per-request context. `authenticate_header` reads the `Authorization` header and **only remembers the token**. It does no checking and never fails. A missing or malformed header is remembered and reported later, only if a protected field asks. That is why public fields keep working even when the app sends a garbage token.
2. **Strawberry** sees `me` has `permission_classes=[IsAuthenticated]` and runs it first.
3. **`auth/permissions.py` → `IsAuthenticated`** asks the context: who is calling?
4. **`auth/context.py` → `AuthContext.principal()`** starts the real check, **once**. If two fields in the same request both need the user, the second one waits for the first one's answer (`_once`). Without this, a request with three protected fields would verify the ticket three times, concurrently.
5. **`auth/session.py` → `resolve_principal`** calls **`auth/firebase.py` → `FirebaseVerifier.verify`**. It reads the header, accepts only RS256, picks Google's public key by `kid` from `KeyCache` (in memory, refreshed ahead of expiry), and checks signature, audience (our project), issuer, expiry, a sane uid, `auth_time` not in the future, and that the sign-in method is allowed by `FIREBASE_ALLOWED_PROVIDERS`.
6. **Back in `session.py`**: the **revocation floor** note is read from Redis; a ticket issued before it is refused as `revoked`. Then the **identity cache** note is read.
7. **Only if the identity note is missing** does it ask Postgres (`users/selectors.py` → `user_get_by_external_id`). No row: `no_account` (valid ticket, but `startSession` was never called). Deleted or inactive: `account_deleted`. Otherwise it saves a 5-minute note.
8. A **`Principal`** (user id and role) comes back. The permission returns true. Only now does the `me` resolver run and load the user row for the fields you asked for.

If Redis is down, ordinary requests still work (Postgres answers; an error is logged). Sensitive operations (`completeSignUp` and `accountDelete`) are checked with `strict=True` and are **refused**, so an outage cannot be used to slip a revoked ticket through where it matters. (`startSession` is not strict: it only creates or returns a guest.)

### Why not middleware?

Django middleware wraps the whole HTTP request, but Core decides **per field**. Public fields must work with a bad token; `startSession` needs the ticket but no Core user yet; sensitive fields need the strict check. So the token is checked on demand in the GraphQL context, not in middleware. Django's own session middleware is still there, for the admin site only.

### What a resolver looks like, for real

From `auth/graphql.py`, simplified:

```python
@strawberry.mutation
async def complete_sign_up(self, info: Info, input: CompleteSignUpInput) -> Me:
    principal = await context_of(info).auth.principal(strict=True)   # who is calling
    await enforce_per_uid(COMPLETE_SIGN_UP_PER_UID, principal.identity.uid)   # rate limit
    user = await sync_to_async(complete_sign_up)(      # the rules live in the service
        principal.identity,
        principal.user_id,
        terms_version=input.terms_version,
        privacy_version=input.privacy_version,
        first_name=input.first_name,
    )
    return Me.from_user(user)
```

The resolver only gathers facts and calls the service; the service does the rules. `sync_to_async` is there because the services use Django's regular (blocking) database code.

---

## 7. Errors the app can see

All have `errors[0].extensions.code`; auth ones also have `extensions.extra.reason`.

| `code` | `reason` | When | What the app should do |
| --- | --- | --- | --- |
| `unauthenticated` | `missing` | No `Authorization` header on a protected field | Sign in / start a session |
| `unauthenticated` | `invalid` | Malformed header, bad signature, wrong audience or issuer, future `auth_time` | Sign in again |
| `unauthenticated` | `expired` | Token older than its lifetime (one hour) | **Refresh the token and retry once** |
| `unauthenticated` | `revoked` | Token issued before the revocation floor (account deleted) | Sign in again |
| `unauthenticated` | `provider_not_allowed` | The sign-in method is not enabled (e.g. phone) | Use another method |
| `unauthenticated` | `no_account` | Valid ticket, but `startSession` has not run | Call `startSession` |
| `unauthenticated` | `account_deleted` | The account was deleted or blocked | Show "account deleted" |
| `service_unavailable` | n/a | Core cannot check tickets right now (keys missing, or Redis down on a sensitive call) | Retry shortly; **do not sign the person out** |
| `signup_required` | n/a | A guest used a customer-only field | Show the sign-up screen |
| `verification_required` | n/a | `completeSignUp` while still anonymous | Link Google, email, or phone first |
| `email_not_verified` | n/a | Email and password account, link not clicked yet | Send / ask to click the verification email |
| `sign_in_stale` | n/a | Last real sign-in older than 5 minutes (`completeSignUp`, `accountDelete`) | Re-authenticate with the password, then retry |
| `already_signed_up` | n/a | `completeSignUp` on a customer | Treat as done |
| `consent_required` | n/a | Terms or privacy not accepted | Show the consent screen |
| `email_taken` | n/a | Another Core account already has this email | Sign in to that account instead |
| `rate_limited` | n/a | Too many calls (see below) | Wait and retry |

Rate limits on Core's own operations: `startSession` 30 per hour per IP and 10 per minute per user; `completeSignUp` 10 per hour per user; `accountDelete` 5 per day per user. Firebase throttles its own sign-in, email and password calls.

---

## 8. File map and reading order

All under `shazlo-server/shazlo/`. Read in this order:

| # | File | What it holds |
| --- | --- | --- |
| 1 | `api/schema.py` | Where the pieces are glued into one schema. Short |
| 2 | `api/views.py` | The `/graphql` view and how the context is built |
| 3 | `auth/identity.py` | The small vocabulary: `VerifiedIdentity` (what a ticket proves), `InvalidToken`, `AuthUnavailable` |
| 4 | `auth/context.py` | Keeps the token; checks it once on demand |
| 5 | `auth/permissions.py` | `IsAuthenticated`, `IsCustomer` |
| 6 | `auth/firebase.py` | Verifies a ticket: key download, key cache, the checks |
| 7 | `auth/session.py` | From a verified ticket to a Core user: revocation floor, identity cache, Postgres |
| 8 | `auth/services.py` | The rules: `start_session`, `complete_sign_up`, `delete_account` |
| 9 | `users/services.py` | Writing users: get-or-create guest, complete sign-up, anonymise, addresses, devices |
| 10 | `auth/graphql.py` | The thin API layer: `publicConfig`, `me`, `startSession`, `completeSignUp`, `accountDelete` |
| 11 | `auth/rate_limits.py`, `core/rate_limit.py` | The limits |
| 12 | `auth/deletion.py`, `auth/identity_admin.py` | Removing the Firebase user after a deletion |
| 13 | `auth/account_graphql.py` | Addresses, devices, `serviceability` |
| 14 | `users/models.py` | The tables |

A tip for the whole codebase: **tests mirror the files.** `auth/tests/test_session.py` explains `session.py` by example, `test_firebase_verifier.py` explains the verifier, and so on.

---

## 9. Hands-on exercises

Run these with the server and Postman set up. Each takes a few minutes.

1. **Watch a guest get created.** Run Postman 0a, then `startSession`. In a SQL shell (`docker compose exec postgres psql -U shazlo`), run `select id, is_guest, external_auth_id from users_user;`. Find the row.
2. **See idempotence.** Run `startSession` twice. Count the rows.
3. **Read the Redis notes.** Run `docker compose exec redis-cache redis-cli keys 'auth:*'` after a `me` call, then `ttl` on the key it shows. Run `docker compose exec redis-cache redis-cli flushall`, call `me` again, and watch it succeed (it refilled from Postgres).
4. **Break a ticket.** Change one character of the token and call `me`. Read the `reason`.
5. **Hit a limit.** Call `startSession` eleven times in a minute with the same token. Read the error.
6. **Make a test fail.** In `auth/firebase.py`, change `audience=self._project_id` to `audience=None`, run `uv run pytest shazlo/auth/tests/test_firebase_verifier.py`, and see which tests catch it. Then undo the change.
7. **Trace with a breakpoint.** Put `breakpoint()` at the top of `resolve_principal` in `session.py`, run `uv run pytest shazlo/auth/tests/test_session.py -k cache -s`, and step through with `n`.

---

## 10. Glossary

| Term | Plain meaning |
| --- | --- |
| **Authentication** | Proving who you are |
| **Authorization** | What you are allowed to do (guest or customer) |
| **Firebase** | Google's service that handles sign-in for us |
| **ID token / ticket** | A signed statement from Firebase: "this is user X". Lasts one hour |
| **JWT** | The format of the ticket: three dot-separated parts (header, claims, signature) |
| **Claim** | A fact inside the ticket: `sub` (uid), `exp` (expiry), `aud`, `iss`, `email_verified`... |
| **uid** | Firebase's id for a user |
| **Provider** | How someone signed in: `anonymous`, `google.com`, `password`, `phone` |
| **Anonymous / guest** | A Firebase user with no identity yet, created silently on first launch |
| **Linking** | Attaching a Google or email credential to an existing guest, keeping the same uid |
| **Verified email** | The person proved they own the address by clicking a link |
| **Recent sign-in** | A real sign-in within the last 5 minutes (`auth_time`). Refreshing the ticket does not count |
| **Revocation floor** | A time in Redis: tickets issued before it are refused, even if Google still says they are valid |
| **Identity cache** | A 5-minute note in Redis: uid to Core user and role |
| **Principal** | Core's name for "the caller": user id plus role |
| **Resolver** | The Python function that runs for a GraphQL field |
| **Context** | Per-request data passed to every resolver |
| **Permission class** | A guard that runs before a resolver |
| **Service** | A plain function holding a rule, with no GraphQL in it |
| **Strict** | Refuse instead of guessing when Redis is unreachable. Used for sensitive operations |
| **Fail closed** | When unsure, refuse |
| **Idempotent** | Doing it twice has the same effect as once (`startSession`) |
