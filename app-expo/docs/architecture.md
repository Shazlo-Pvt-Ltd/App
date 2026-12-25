# Shazlo Android app: master architecture plan (revision 3.4, frozen 2026-11-15)

Changes after the freeze are made only through an ADR in `adr/`, when a P0 spike or a Core contract requires it.

Planning only. Nothing here is implemented or tested.
- `app/` (the live app), Core code and `schema.graphql` are not changed by this plan.
- Core changes are listed as backend dependencies (section 18) and are delivered as separate Core changes under `shazlo-server/CLAUDE.md`.

Labels used:
- **[Verified]**: read in Core's code on 2026-11-15.
- **[Docs only]**: stated in the docs, not in the code.
- **[Proposed]**: a change that does not exist yet.
- **[Open]**: needs a decision or a test.

Paths:
- Core paths are relative to `shazlo-server/shazlo/`.
- Docs live in the repo root `docs/`.
- The working tree is the unmerged Phase 6 branch. Everything cited exists on `main` except `vendor_not_approved` and `/internal/v1`.

---

## 1. Context and goals

Shazlo is a swipe-first fashion shopping app for Ahmedabad.
- **Backend:** Core (Django 6 + Strawberry GraphQL, Firebase auth, Postgres) is built through Phase 5.
- **Live app:** `com.shazlo.mobile` (bare RN 0.80) talks to the legacy backend.
- **This plan:** a replacement in a new folder `app-expo/` that talks only to Core. Production grade, for a small team.
- **First release:** an Android MVP (section 2).

Principles:
- Order integrity and data safety come before convenience.
- The server is the authority for prices, stock, payment and role.
- Use as few technologies and layers as the problems require.

---

## 2. MVP scope (first Android release)

| In the MVP | Notes |
| --- | --- |
| Authentication | Guest start (anonymous), email sign-up and sign-in with verification, Google sign-in, sign-out, **account deletion** (Google Play requires in-app deletion for apps that create accounts), one-time legacy cleanup and notice. (Amended 2026-12-21, redesign Phase B: deletion is built, as the S-43 dialog from Profile; see section 9) |
| Product feed | Swipe deck on `feed`, with Filters (S-16): collection, price, category, fabric, colour and brand; no size until Core has one (core-asks P2 #8). (Amended 2026-12-21, redesign Phase B: the filters row under the Discover header opens Filters at a section; the collection, WOMEN, MEN or All, is one per person, shared by Discover, Stores and every store deck, and remembered on the device. The Mystery coins pill opens a static sheet, behind the `mysteryCoins` flag, until Core has a coin balance. Amended 2026-12-22, the user's pick from the options book, A-SW-12 · 3: Filters is a tall sheet over the deck with a rail of filter types (Show, Price, Shops, Category, Colour, Fabric), each but Show with a count of picks, and the chosen type on the right; Shops has its own search and a Big labels group. By the user's request only the deck's top bar chooses the collection, WOMEN or MEN; the sheet has no gender control, and All is no longer offered. The deck's background is the same lilac for every collection, as the design draws it (by the user's choice on 2026-12-23; MEN was slate blue before). The button reads "Show results" until Core can count matches (core-asks #17). On the card, dragging dims the photo and shows LIKE, PASS or CLOSET, and a pinch zooms the photo, as the legacy app did) |
| Stores | (Added 2026-12-21, redesign Phase B.) The Stores tab lists Core's `stores(gender, search)` for the shared collection, with a search by name. (Amended 2026-12-24: the app always asks for the whole list and searches it itself. Core builds the whole list for any search and counts each ask against the feed's rate limit.) A store opens its own deck (S-39) inside the tabs: the same deck and filters for one store (`vendorId` or `brand`), without Brand, headed by the store's name, with the Discover tile shown as the tab in use. WOMEN or MEN goes back to Discover, Android's Back to Stores |
| Swipe actions | Right = LIKE, left = DISLIKE, up = add to cart (customers; guests see the join sheet), down = save to a closet (customers; guests see the join sheet). (Amended 2026-12-16: down was disabled while closets were deferred; it comes with closets in P4b) |
| Liked products | Liked tab (needs B2) |
| Product details | Images, variants (size), price, returnable flag, add to cart. (Amended 2026-12-24, by the user's decision: no link-out. A piece Core does not sell says it cannot be added to the bag; `externalUrl` is no longer read.) (Amended 2026-12-13: on Discover the details are the back of the card, turned over in place as in the design screen "Product": description, material, returns. Amended 2026-12-21: then Reviews, which come from Core's `productReviews`: each reviewer's first name, a line of their review, and the customer photos, which open bigger. The size a reviewer bought waits for Core to have it) |
| Cart | View, change quantity, remove. (Amended 2026-12-21, redesign: one piece per size, with size chips on each line and no quantity stepper; a size already in the bag says so. Until Core has `cartSetVariant`, a size change is an add then a remove (amended 2026-12-22, review of PR #132): the old size comes out only once Core's bag is known to hold the new one, so the piece is never lost, and if the old one cannot come out the bag says it holds both. An add whose answer is lost is settled by reading Core's bag, and nothing more is added until it can be read. Amended again 2026-12-22, by the user: people can buy two or more of the same size, so a stepper on each line sets how many, from 1 to 5; one change of a line is sent at a time, then the latest number asked for. Adding a size already in the bag elsewhere still adds nothing and points to the bag) |
| Addresses | Add, edit, delete, default, pincode serviceability (needed for checkout) |
| Checkout | COD and UPI on delivery, through B21's two-step attempt |
| Orders | Order history (paged), order detail with status history, cancel while PLACED or CONFIRMED (Core supports it; avoids support calls for COD). (Amended 2026-12-21, redesign Phase B: returns. A DELIVERED order offers Return items (S-37): pick pieces and one of four reasons, sent with `returnRequest`, never resent. Until Core has per-piece `returnable` and `returnableUntil` (core-asks P1 #3), every piece is listed and Core's own refusals show per piece) |
| Closets | (Added 2026-12-16, by decision: closets are important to the product.) Your closets: create, save pieces (the down-swipe, Move to closet from the bag, Add to closet from Liked), remove, add a closet's pieces to the bag. Shared closets: invite by an https link that opens the app (App Links), join, leave, see who added what. Core supports all of it (B29, B30). (Amended 2026-12-21, redesign Phase B: a closet's More options is a sheet with Rename (owner and editors) and Delete (owner only), through Core's `closetRename` and `closetDelete`) |
| Feedback | (Added 2026-12-21, redesign Phase B.) Give your feedback (S-41), from Profile: a star rating, an optional topic and a message, sent through the phone's mail app to the support address until Core has `feedbackSubmit` (core-asks P1 #5) |

| Deferred (post-MVP) | Why |
| --- | --- |
| Online payments (Razorpay) | Never run against real Razorpay; switch off in Core |
| iOS | Separate initiative (Apple account, APNs) |
| Push notifications | Needs B6 and a real FCM project; order status is visible in the app |
| Deep links, product sharing | Non-essential. (Amended 2026-12-16: App Links for closet invites are in the MVP, with closets; they need the website's `assetlinks.json` before release.) (Amended 2026-12-17: product sharing is in the MVP, built in P3: the card's Share button and share sheet send Core's `shareUrl`, `www.shazlo.store/p/<name>--<id>`. Until P4b's App Links also cover `/p/`, the link opens the website, which must show the product there before release) (Amended 2026-12-17, P4b: the app's App Links cover `/c/` and `/p/` on `www.shazlo.store`; a `/p/<name>--<id>` link opens the product on the Liked card's layout, headed "Product", as the canvas has no page for a shared product. They open the app only once the website's `assetlinks.json` lists the app; until then, the website) |
| Discover similar | Non-essential; B12 not built. (Amended 2026-12-21: feed filters and shops are built in the redesign's Phase B, on Core's `feed` filters, `feedFilterOptions` and `stores`; see the MVP table) |
| Rewards, profile fields, search | Not in Core; dropped from v1 |
| Analytics beyond swipes | Decision U3 |

---

## 3. Verified Core facts that drive the design

**Transport and errors**
- GraphQL lives at `/graphql`.
- Errors are shaped `extensions: {code, extra}`. The detail fields (`reason`, `retry_after`, `fields`, `lines`, `variantIds`) sit under `extensions.extra` (`core/exceptions.py:10-14`). [Verified]
- Core has no mapping from error code to HTTP status. Error responses come back as 200 or 400 (`conftest.py:78`), and which status applies to which error is **[Open, P0 spike]**. The client must decode both. [Verified]
- Unexpected errors are masked as "Unexpected error". `X-Request-Id` is accepted from the client and echoed back. [Verified]
- `rate_limited` carries `extra.retry_after` in seconds. [Verified] The limits:
  - swipes 300/min, with each event counted;
  - feed 60/min;
  - cart writes 120/min;
  - `orderPlace` 10/min;
  - order writes 30/min;
  - `startSession` 30/hour per IP and 10/min per uid.
- Depth limit 10, alias limit 15, introspection off in production. Persisted queries only, in staging and production (Core ADR 0011). (Amended 2026-12-22: Core's half was built in #116, the app's half follows it.) [Verified]

**Auth**
- Requests carry a Firebase ID token, verified locally. The allowed providers are anonymous, google.com and password. [Verified]
- `unauthenticated` reasons: `missing`, `invalid`, `expired`, `provider_not_allowed`, `revoked`, `no_account`, `account_deleted`. Related codes: `service_unavailable`, `signup_required`. [Verified]
- Revocation uses Core's own Redis floor. The role comes from the database, never from token claims. **Core does not verify App Check.** [Verified]
- `startSession: Me!` creates the guest row and is safe to repeat. [Verified]
- `completeSignUp` turns the **same row** from GUEST into CUSTOMER. It needs a verified email or phone, and an `auth_time` no older than 300 s (`sign_in_stale`). [Verified]
- A returning user's new guest data is abandoned (ADR 0009). [Verified]
- `accountDelete` needs an `auth_time` no older than 300 s. **[Open, P1]** whether a guest whose anonymous sign-in is older than that can delete at all (B9).
- `publicConfig` has only `signInMethods`. [Verified]
- Guests may use `me`, `feed`, `product`, swipes and device registration. Cart, addresses, closets and orders require CUSTOMER. [Verified]

**Feed and swipes**
- `feed(input): FeedBatch {slateId, products, category, explanation}`. Each call returns a fresh slate of up to 10, with no cursor. An empty `products` list means the user has seen everything. [Verified]
- Core excludes only products this user has a `SwipeEvent` for. [Verified]
- `swipeRecordBatch(inputs): Boolean!` takes at most 50. [Verified]
  - It is not one transaction: a `validation_error` at index k leaves events 0..k-1 committed, and the error does not say which index failed.
  - Unknown or hidden products are skipped silently.
  - A duplicate `clientEventId` is a silent no-op, and the id is unique per user.
- `dwellMs` must be 0..3,600,000 and `position` 0..1000. [Verified]
- `Product.images` is `{url, angle, position}` only. There is **no stock field** anywhere, and Core contains no Cloudinary logic. [Verified]

**Cart, checkout, orders**
- One cart per user (OneToOne, created lazily). `Cart` has no id; `CartLine.id` is stable. Prices are live. [Verified]
- Stock is checked only at order placement. [Verified]
- `cartAdd` **adds to** the quantity. `cartSetQuantity` sets it absolutely, and `cartRemove` is safe to repeat. [Verified]
- `orderPlace` has no binding to the cart the person confirmed; it places whatever the cart holds at execution time, and stores nothing on failure (`orders/checkout.py:112-174`). [Verified] **The app does not use it** (section 11).
- Payment methods are `COD | UPI_ON_DELIVERY | ONLINE`; online payment is off by default. [Verified]
- `orders(cursor, limit)` returns a plain list, 20 per page by default and 50 at most. `orderCancel` is safe to repeat. [Verified]
- Push data is `{type:"order", kind, order_id, status}` with no Android channel. FCM has never been run against a real project. [Verified]

**Legacy app**
- No Firebase auth: the legacy backend trusts a `user_id` sent by the client. [Verified]
- The live app uses the same Firebase project (`shazlo-c3712`) and the same package name. [Verified]
- Local data survives an in-place update: `persist:root` (name, email, phone), `user_cart`, `FCMToken1`, the tutorial flags, and the default MMKV instance's `seen_ids`. [Verified]
- No user-data import exists. The docs contradict each other on whether real users exist (U12).
- The repo says versionCode 19, while `core-build-plan.md:137` says 25 is live.

---

## 4. Technology decisions

| Area | Decision | Why |
| --- | --- | --- |
| Runtime | Expo SDK 58, RN 0.88, TypeScript strict + `noUncheckedIndexedAccess`, Hermes | current; New Architecture mandatory |
| Dev target | EAS development builds (never Expo Go) | RN Firebase, Google sign-in, App Check are native |
| Navigation | Expo Router, routes in `src/app/`, typed routes | file-based routing |
| Server state | **Apollo Client 4**, normalized cache, the only server-state manager | GraphQL-only backend; every type except `Cart` has an id |
| UI state | zustand, small stores owned by features | never holds server data |
| Durable local data | **`expo-sqlite`**: one database file per signed-in identity (WAL, transactions, sync API) | swipe queue and checkout attempts need atomic multi-row state changes and indexed queries; per-user files give hard isolation |
| Lightweight storage | **`react-native-mmkv`**: one named, unencrypted, device-wide instance | small non-sensitive preferences read synchronously at startup |
| Secrets | `expo-secure-store`: only the per-identity database key | the only secret the app holds |
| Auth | `@react-native-firebase/app`, `auth`, `app-check`; `@react-native-google-signin/google-signin` | ADR 0009 (Play Integrity is native only) |
| Codegen | GraphQL Codegen client preset from `../shazlo-server/schema.graphql`, output committed, CI drift check; also emits the persisted-document manifest for B8 | introspection is off in production |
| Gestures | Reanimated 4 + worklets + Gesture Handler 3 | UI-thread swipe |
| Images | `expo-image` | caching, prefetch |
| Theme and launch | `userInterfaceStyle: 'automatic'`; `expo-system-ui` (the root view's background follows the theme); `expo-splash-screen` (white launch screen in light, `#0E0B09` in dark, the wordmark 150 wide); `@expo-google-fonts/roboto-mono` (order numbers and the version line) embedded by the `expo-font` plugin. (Added 2026-12-22, redesign Phase C) | dark mode follows the phone, with a Light / Dark / System choice in Profile |
| Observability | `@sentry/react-native` | crashes, request-id breadcrumbs |
| i18n | i18next + expo-localization, English first | Hindi/Gujarati later |
| Tooling | ESLint (boundaries), Prettier, Jest + RNTL + MSW, Maestro, GitHub Actions | |
| Not used | TanStack Query, `apollo3-cache-persist`, Facebook SDK, Expo Go, Firebase JS SDK | ADRs 0002, 0004 |

Post-MVP additions only when their phase starts: `expo-notifications` (push), `react-native-razorpay` (online payments).

---

## 5. Architecture and dependency boundaries

```
src/app (routes)
   │  imports
   ▼
src/application (bootstrap, lifecycle, 3 use cases)
   │
   ▼
src/features/*  ──►  src/session  ──►  src/infrastructure  ──►  src/lib
        └──────────►  src/ui  (design system)
```

Rules, enforced by ESLint boundaries (CI fails on a violation):
1. **`app`**: route files only. Each may import `application`, a feature's public `index.ts`, `session`, `ui` and `lib`. No business logic, and no components defined inside `src/app/`.
2. **`application`** may import feature public APIs, `session`, `infrastructure` and `lib`. It is never imported by features.
3. **`features/X`** may import `session`, `infrastructure`, `ui`, `lib` and its own files. It never imports another feature or `application`.
4. **`session`** holds the session state machine and `useSession()` (role, uid, status). It may import `infrastructure` and `lib`. Features read the role from here, so guest gating needs no cross-feature imports.
5. **`infrastructure`** modules may import each other and `lib`, never higher layers. Anything they must call back into (`ensureSession`, `onSignedOut`) is injected by `application/bootstrap.ts`.
6. **`ui` and `lib`** import nothing app-specific.
7. **`features/*/domain/`** imports no React, React Native or I/O.
8. **Colours** (added 2026-12-22, redesign Phase C): only `src/ui/tokens` and `src/ui/theme` read the static palettes (`lightColors`, `darkColors`, `palettes`, `lightWashes`, `darkWashes`, `washPalettes`). Every component reads the active ones through `useColors()`, `makeStyles()` or `useWashes()` from `ui`, so it follows the Light / Dark / System choice. ESLint's `no-restricted-imports` enforces it (`STATIC_PALETTES` in `eslint.config.js`); tests may import the palettes to pin values. No raw hex or rgba outside `src/ui/tokens`.

**Simplified application layer (revision 3.3).** Only what is genuinely cross-feature or lifecycle-wide:

| Item | Why it exists |
| --- | --- |
| `bootstrap.ts` | Composition root. Builds the Apollo client, opens the stores, wires the injected callbacks. Called once from `_layout.tsx` |
| `lifecycle.ts` | Runs the identity-change sequences in section 9: stop the flusher and client, close the database, open the new uid's database, create a new client, restore the snapshot. Also reacts to AppState and NetInfo (swipe flush, checkout reconciliation, foreground revalidation). Replaces revision 3.2's two coordinators. (Not built as of 2026-12-25: the snapshot restore, and anything on NetInfo.) |
| `legacyCleanup.ts` | One-time cleanup of the live app's local data (section 13) |
| `use-cases/recordSwipe.ts` | feed + cart: an up-swipe needs a size choice and a cart write before the event is queued |
| `use-cases/completeCheckout.ts` | cart + addresses + checkout + orders: the B21 attempt lifecycle and cache updates |
| `use-cases/upgradeGuestAccount.ts` | account + feed queue: flush, link, `completeSignUp`, resume a pending cart intent |

**Removed from 3.2:**
- `addProductToCart` became a cart feature hook that reads the role from `session`.
- `joinClosetFromInvite` is deferred with closets.
- `sessionCoordinator` and `syncCoordinator` became `lifecycle.ts`.

The swipe queue stays inside `features/feed`. Routes compose features by passing callbacks from use-case hooks.

---

## 6. Folder structure

```
app-expo/
├─ app.config.ts  eas.json  codegen.ts  tsconfig.json  eslint.config.js  jest.config.ts  .nvmrc  README.md
├─ docs/  adr/0001..0006  error-codes.md
├─ .maestro/  flows/  scripts/
├─ assets/  fonts/  images/  design/ (incl. tab-discover-dark.png and tab-discover-active-dark.png, the dark Discover tiles; added 2026-12-22)
└─ src/
   ├─ app/                       routes only
   │  ├─ _layout.tsx  +native-intent.tsx (reserved for post-MVP links)
   │  ├─ (onboarding)/  (auth)/  (tabs)/{index (deck), closets, stores, liked, cart, profile, store (a store's deck, hidden tab)}
   │  ├─ product/[id].tsx  liked/[id].tsx  checkout/{address,review,result}.tsx  orders/{index,[id],[id]/return}.tsx  addresses/  settings/delete-account.tsx
   │  ├─ filters.tsx  feedback.tsx  closets/  c/[token].tsx  p/[slug].tsx
   ├─ application/               bootstrap.ts lifecycle.ts legacyCleanup.ts use-cases/{recordSwipe,completeCheckout,upgradeGuestAccount}.ts
   │                             ThemedNavigation.tsx (navigation theme, status bar, root background) tabBar.tsx (themed tab bar, Discover tile per scheme)
   ├─ session/                   domain/session.ts (pure state machine) SessionProvider.tsx useSession.ts api/accountDelete.ts deleteAccountFailure.ts
   ├─ features/                  each: index.ts, screens/, components/, hooks/, api/ (documents), domain/ (pure), __tests__/
   │  ├─ account/                sign-in/up, verify email, profile, delete (screens/DeleteAccountScreen.tsx, the S-43 dialog), screens/FeedbackScreen.tsx + domain/feedback.ts (S-41)
   │  ├─ feed/                   deck/ (Deck, Card, gestures worklets) swipe-events/ (domain/queue.ts, repository.ts, flusher.ts) domain/{classifySwipe,slateFilter}.ts
   │  │                          domain/{filters,filterForm}.ts hooks/useFeedFilters.ts (the shared collection and filters) api/filterOptions.ts screens/FiltersScreen.tsx (S-16) components/{FilterBar,FilterRail,ShopList,FilterChips,PriceFilter,MysteryCoinsSheet,SwipeFeedback}.tsx
   │  ├─ stores/                 api/stores.ts domain/{storeLine,storeSearch}.ts components/StoreCardRow.tsx screens/StoresScreen.tsx (S-38)
   │  ├─ closets/                api/closetManage.ts components/{ClosetOptionsSheet,RenameClosetSheet}.tsx (Rename and Delete)
   │  ├─ orders/                 api/returnRequest.ts domain/returns.ts screens/ReturnItemsScreen.tsx (S-37)
   │  ├─ products/  liked/  cart/  addresses/  checkout/
   ├─ infrastructure/
   │  ├─ graphql/                client.ts cache.ts snapshot.ts operationPolicies.ts errors.ts links/{requestId,authRecovery,retry,errorsAsFailures,headers}.ts gql/ (generated)
   │  ├─ firebase/               app.ts auth.ts appCheck.ts google.ts
   │  ├─ storage/                userDb.ts (expo-sqlite per identity, migrations, key, canary) prefs.ts (MMKV)
   │  └─ monitoring/             sentry.ts logger.ts
   ├─ ui/                        tokens/ primitives/ patterns/ (incl. the product card front, back and display rules, shared by Discover, Liked and the bag; amended 2026-12-14)
   │                             theme/ (AppThemeProvider, useColors, useWashes, useScheme, useAppearance, makeStyles; tokens/ holds lightColors and darkColors; amended 2026-12-22)
   ├─ lib/                       env money uuid time backoff i18n/
   └─ test/                      msw handlers (incl. B3 and B21 simulators), factories, renderWithProviders
```

Clean-code rules:
- One exported component per file.
- Named exports, except in route files.
- Lint warnings for components over 200 lines and functions over 40 lines.
- Constants carry their units in the name.
- No `any`, no `console`, user-facing text only through i18n keys.
- Comments explain why, not what.
- No dead code; an abstraction only on its third use.
- Tests are named as sentences and live beside the code.

---

## 7. Local storage

**Everything in the per-user database is personal data.** Swipe history, likes, cart contents, order history and the account profile all describe one identifiable person. The plan does not claim otherwise.

| Store | Technology | Scope | Encryption | Contents |
| --- | --- | --- | --- | --- |
| Per-user database | `expo-sqlite`, file `user-<sha256(uid)>.db` in the app's private storage | one identity | **SQLCipher, required for the snapshot** (see the tiers below) | see the classification table |
| Preferences | MMKV, instance `prefs` | device | none | onboarding done, legacy-cleanup done, current uid hash, the last Discover collection (tagged with a short uid hash; it can follow the gender the person gave, so it is removed whenever they leave: sign-out, revoked, deleted), UI preferences. **No personal data** beyond that collection (CI test: an allow-list of prefs keys). (Amended 2026-12-22, redesign Phase C: `appearance.colorScheme`, the Light / Dark / System choice, is a device setting, not personal data, and is kept across sign-out and deletion) |
| Credentials | RN Firebase native store | device | managed by Firebase | Firebase session; the app stores no token |
| Database key | `expo-secure-store` (Android Keystore) | per identity | hardware-backed where available | one random 256-bit key per user database |
| Images | expo-image cache | device | none | public catalogue images only |

**Classification of what the per-user database holds:**

| Table | Contents | Personal data? | Why it must persist |
| --- | --- | --- | --- |
| `swipe_events` | `clientEventId`, product id, action, slate id, position, dwell, state, timestamps | yes (behaviour) | correctness: undelivered swipes must survive a crash |
| `checkout_attempt` | `startKey`, `attemptId`, local phase, `updatedAt` (section 11.2). **No address, lines, prices or totals** | minimal (an attempt pointer) | correctness: recovery after an unknown outcome |
| `apollo_snapshot` | `Me` (first name, email, phone), cart, liked page 1, orders page 1 | yes (profile, purchases) | convenience only: faster start, offline display |
| `meta` | schema version, canary | no | integrity |

**Encryption tiers, decided by P0 spike 4:** **Decided 2026-12-15: Tier A.** Spike 4 passed on the device: SQLCipher is compiled in, the file cannot be read without its key, it reopens with the key from SecureStore, and the Apollo snapshot is read back after the app was force-stopped. Tier B and U16 are not needed.
- **Tier A (target):** SQLCipher is available in SDK 58's `expo-sqlite`. The whole database is encrypted, and all four tables are persisted.
- **Tier B (fallback):** SQLCipher is not available, or fails the spike.
  - `apollo_snapshot` is **disabled**: no profile, cart, liked or order cache on disk. Screens load from the network and show their loading and offline states.
  - `swipe_events` and `checkout_attempt` are still stored, because correctness needs them. They hold no names, emails, phones, addresses or prices. They are protected by Android's app sandbox, Android file-based encryption at rest, `allowBackup: false`, and deletion on sign-out rules (section 9).
  - This residual behavioural data is declared in the Play data-safety form.
  - **Tier B needs explicit acceptance (U16)** before P1 continues. No other library is added.

**Rules:**
- Each database has a schema version and forward migrations.
- **One database is open at a time,** and it always belongs to the current Firebase uid. Opening checks that the file's stored uid hash matches the current uid.
- **Retention:** a database left on the device after sign-out keeps only `swipe_events` and `checkout_attempt`, because the snapshot is deleted at sign-out. Such a database is deleted after 30 days without that user signing in again. (Not built as of 2026-12-25: nothing deletes it for its age.)
- **`accountDelete`, and an abandoned guest,** delete that uid's file and key immediately. (Amended 2026-12-21: account deletion also removes the remembered Discover collection in prefs at once, and so does a leave for `revoked` or `account_deleted`, which Core sends only for a deleted account: that leave deletes the uid's file and key too.)
- **Key loss** (missing key, a file SQLite cannot read, or canary mismatch): the file is deleted and recreated, and the event is reported. This is the single accepted loss path (section 14). Any other failure to open (a full disk, an I/O error, a schema newer than the app) keeps the file, and the swipe queue tries to open it again with a growing wait while that person stays signed in.
- `android.allowBackup: false`, so a backup restore can never pair a database with a missing key.

---

## 8. Apollo cache, persistence and invalidation

**One manager:** Apollo holds all server data, and zustand holds UI state only. The snapshot is a copy of Apollo's own query results, not a second store.

**Type policies**
- `Cart: { keyFields: [] }`: one cart per user (OneToOne), and the cache is cleared on identity change.
- `orders`: `keyArgs: false`, merge appends by `cursor` and de-duplicates by reference; a refresh replaces page 1.
- `likedProducts` (B2): the same cursor merge, de-duplicated by each like's `cursor`, because a `LikedProduct` has no id. (Amended 2026-12-13.) A refetch overwrites the list (Apollo's `refetchWritePolicy`), so a like removed elsewhere leaves it.
- The feed is not cached as a list. The feed engine owns the deck and de-duplicates by product id.

**One Apollo client per identity.**
- `bootstrap.ts` creates a new `ApolloClient` and `InMemoryCache` each time the session identity changes. The previous client is stopped (`client.stop()`) and discarded.
- So a response to a request made for user A can never be written into user B's cache.
- The headers link of each client carries that client's `expectedUid` (section 10).

**Persistence (selective snapshot, `apollo_snapshot` table; Tier A only, section 7)**

**Not built as of 2026-12-25.** The table exists, but only the P0 spike writes or reads it: every start loads from the network, and with no network at launch the session ends in `error`. The rules below, and the other mentions of restoring or deleting the snapshot, describe the intended design.
- Persisted documents: `Me`, `Cart`, `LikedFirstPage`, `OrdersFirstPage`. In Tier B nothing is persisted.
- Written at most once per second after a cache change. Restored with `writeQuery` once the identity is known.
- The key is `{CACHE_VERSION}`, a hash of the generated documents plus the runtime version. A mismatch discards the snapshot.
- Not persisted: feed, product detail, addresses, order detail, payment state, checkout quotes.

**Fetch and invalidation rules**

| Data | Fetch policy | Invalidated or refreshed when |
| --- | --- | --- |
| `me` | `cache-first` after `startSession` | every launch (`startSession`); after `completeSignUp` |
| `cart` | `cache-and-network` on focus | after each cart mutation (the result replaces it); after checkout commit (set empty); on foreground if older than 60 s |
| Liked list | `cache-and-network` on focus | refetched after any batch containing a LIKE with status `RECORDED` or `DUPLICATE`. **Only `likedProducts` from Core counts as "liked".** LIKEs still unacknowledged appear in a separate "Saving…" row, marked as not yet saved. A LIKE that ends `SKIPPED` or `rejected` is removed from that row and never shown as liked (section 12). (Amended 2026-12-14: the row is a count, "Saving 2 likes…", because queue rows hold ids only, no product details; the list is refetched whenever that count drops, after a sending round.) |
| `product(id)` | `cache-and-network` | price and variants are always re-checked on the network for the detail screen |
| Orders list | `cache-and-network` | after a checkout commit (evict page 1, then refetch); after `orderCancel` (the result updates the entity); on pull-to-refresh |
| Order detail | `network-only` | every open: status and payment are authoritative |
| Addresses | `network-only` at checkout and on the addresses screen | after save or delete (update the list in place) |
| Checkout quote | not cached | from `checkoutStart` only |

**Identity change:** the exact sequences (sign-out, account switch, deletion) are in section 9. Each ends with the old client stopped, the old database closed, and a new client and database for the new uid.

**Optimistic updates** apply only where the server result fully replaces the guess: `cartSetQuantity` and `cartRemove`. Apollo reconciles with the response or rolls back on error. The deck's advance is local UI state.

---

## 9. Authentication and session

Ownership:
- **Firebase identity:** RN Firebase owns credentials and token refresh.
- **Core session:** the user row created by `startSession`.
- **Authorization:** `Me.role` from Core. UI gating uses the role, but **Core enforces every rule**. The client never assumes it may do something because of cached data.

State machine (`session/domain/session.ts`):

| State | Enter when | Next |
| --- | --- | --- |
| `initializing` | launch | `guest`, `customer`, `unauthenticated`, `error` |
| `unauthenticated` | no Firebase user, or after sign-out | `initializing` (anonymous sign-in) |
| `guest` | role GUEST | `upgrading`, `customer` (returning sign-in), `unauthenticated` |
| `upgrading` | link, verify, re-authenticate, `completeSignUp` | `customer`, `guest` (given up, or stepped back from the verify or details screen; an email already linked stays on the guest) |
| `customer` | role CUSTOMER | `leaving` |
| `leaving` | sign-out, account switch, deletion, or `revoked`/`account_deleted` received | `unauthenticated` (then a fresh guest) or `initializing` (new account) |
| `error` | `service_unavailable`, or no network at boot without a snapshot | `initializing` (Try again on Discover, Stores, Liked, Profile, Sign in, Sign up, a closet invite or any screen that needs an account, or the app back in the foreground; never on a timer) |

`guest` and `customer` both go to `leaving` for any identity change. While in `leaving`, the deck, cart and checkout accept no new actions.

Carry-over rules:
- **Linking (same uid):** swipes carry over, and so does the same database file. Guests have no cart, addresses or orders to carry.
- **Returning-user sign-in (different uid):** the guest's data is abandoned (ADR 0009). See the account-switch sequence below.
- **Guest gating:** an up-swipe, cart, checkout or addresses opens the "Join Shazlo" sheet.
- **In `error`, nobody is treated as a guest:** Firebase may hold a signed-in customer, so a screen that needs an account, and Profile, say the session could not start and offer Try again, never the join gate.

**Isolation rules, which apply to every sequence below:**
- A user's swipe events are only ever sent with **that user's** Firebase token.
  - The flusher is bound to one uid and one open database.
  - Every client's headers link refuses to send a request when `auth().currentUser.uid` differs from its `expectedUid` (local error `identity_changed`; nothing is sent).
- At most one Apollo client, one database and one flusher exist at a time, all for the same uid.

**Sign-out (customer, or a guest who chooses sign-out):**
1. Enter `leaving`. New swipes and mutations are refused.
2. Checkout: if the phase is `confirming`, `cancelling` or `reconciling`, try to reconcile it (section 11.2) within 5 s.
   - If it is still unresolved, warn: "An order is still being confirmed. If you sign out now, we'll check it next time you sign in." The person chooses to stay or sign out.
   - (Not built as of 2026-12-25: sign-out neither reconciles nor warns. The pointer does stay, and is reconciled when that user next signs in.)
   - The attempt pointer stays in the user's own database.
3. Flush that user's swipe queue with their own token, at most 5 s. Anything unsent stays in their database file; it is never sent under another identity.
4. Stop the flusher. Abort in-flight requests (an aborted batch stays `in_flight` and becomes `retryable` when this user's database is next opened). Call `client.stop()` and discard the client.
5. Delete `apollo_snapshot`. Keep only `swipe_events` and `checkout_attempt`, which hold no profile or purchase data. Close the database.
6. `GoogleSignin.signOut()`, then `auth().signOut()` (a Google failure is logged and never stops the Firebase sign-out).
7. Set the current uid hash in prefs to empty and remove the last Discover collection. Then sign in anonymously, `startSession`, open the new guest's database, and create a new client.

For a guest who signs out, the guest's credentials are gone after step 6, so its file is deleted after step 5 and its unsent swipes are reported as lost. This is ADR 0009's rule.

**Account switch (a guest signs in to an existing account):**
1. Enter `leaving`.
2. Flush the guest's queue with the **guest's** token, at most 5 s, **before** calling `signInWithCredential`. After that call, the guest's credentials are gone.
3. Stop the flusher, then stop and discard the client.
4. `signInWithCredential` for the account. If it fails, the guest carries on with their database.
5. Once another user is signed in, delete the guest's database file and key. The guest is abandoned (ADR 0009). (Amended 2026-12-25: the deletion used to be listed before the sign-in, which would lose a guest's unsent swipes to a wrong password. The count of unsent swipes is not reported yet.) Then `startSession`.
6. Open that account's database, which may hold its own events from an earlier session. Its flusher resumes them with that account's token. Then create a new client and restore the snapshot (Tier A).

**Account deletion:**
0. Ask Core for the person's orders (`OpenOrders`, every page). With one placed, confirmed, shipped, `return_requested` or `returned` (its refund not yet paid), or when Core cannot say, nothing is deleted: the erasure sweep would blank the name, phone and address still needed to deliver, collect or refund. The dialog says so and leads to Your orders. Only the app checks this; Core should too (core-asks P1 #18).
1. Re-authenticate while still `customer` (password, or Google's account picker), then force a fresh ID token.
2. Enter `leaving('deletion')`. No new actions; the client stays for the deletion itself.
3. `accountDelete`. A refusal (`sign_in_stale`, `rate_limited`, `service_unavailable`, or no network) goes back through `leave_aborted`: `leaving('deletion')` is called off and the person is the same customer on the same client, and the dialog says why. An unknown outcome (a network, server or masked error after sending) is checked with the `AccountProbe` query (`me { id }`) before anything else: `revoked` or `account_deleted` means the deletion happened. Core anonymises the row in one transaction and only then, outside it and as a best effort, sets a revocation floor and drops the cached identity (`auth/services.py:93-101`). So the same token is normally refused `revoked` and a newer one `account_deleted`; if those Redis writes failed, `me` still loads the row itself and answers `account_deleted`. Nothing is resent.
4. Stop the flusher and the client.
5. `GoogleSignin.signOut()`, then `auth().signOut()` (a Google failure is logged and never stops the Firebase sign-out).
6. Delete the uid's database file and key, and the remembered Discover collection.
7. A fresh guest starts without waiting for the network, and the dialog's route lands on Welcome (S-01).

Unsent swipes are never flushed: Core deletes the account's data anyway.

A deleted identity found at boot (the app was killed after Core committed) is signed out and its data deleted, and a fresh guest starts, once per start. Each client tells the lifecycle which identity a refusal was for, so a late `revoked` for the deleted identity never signs out the guest that came after it.

**`revoked` or `account_deleted` from Core:** run the sign-out sequence without step 3, because the token is no longer accepted. Core revokes only when an account is deleted (`auth/session.py:55`, whose one caller is `auth/services.py:100`), so after the sign-out that uid's database file and key are deleted too; unsent events are lost with it. A refusal is acted on only for the client of the identity in use: each client's `onSignedOut` carries its own uid, and the lifecycle ignores one for any other uid. A deleted identity found at boot signs out and starts a fresh guest instead of the error screen.

Flows:
- **Email sign-up:** link the credential → verification email → `reload()` + `getIdToken(true)` → re-authenticate → `completeSignUp`.
- **Google** (amended 2026-12-11, after device testing): one "Continue with Google" on both Sign in and sign-up. Pick the account, then link it to the guest (same uid, so the guest's swipes carry over). If that Google account already has its own Firebase user (`credential-already-in-use`, `email-already-in-use`, or "already linked"), take the returning-user path: sign in to it. A Core customer is then signed in; otherwise the person gives a first name and accepts the terms, then re-authenticate → `completeSignUp`. Firebase cannot sign in "only if the account exists", so consent and first name are asked after linking, not before.
- **Consent versions:** read from `publicConfig` when the person accepts the terms (the sign-up form's submit; Finish sign-up's submit) and sent to `completeSignUp` unchanged. On `consent_outdated` the terms changed since: the person must accept again (the verify step shows the terms box). There is no silent refetch-and-retry.
- **Deletion:** the account deletion sequence above.

Tokens:
- The headers link calls `getIdToken()` on every attempt.
- `expired` → one single-flight forced refresh, then one retry.
- `no_account` → `ensureSession`, then one retry.
- `revoked` or `account_deleted` → enter `leaving` and run the sign-out sequence without the flush.
- `service_unavailable` never signs the person out.

---

## 10. GraphQL transport and retries

Verified Apollo Client 4 behaviour (source and docs; not yet run on Hermes):
- An `ErrorLink` retry re-runs only the links after it.
- A `SetContextLink` re-runs on every subscription.
- `RetryLink` retries network failures only, not GraphQL errors.
- The error classes are `CombinedGraphQLErrors` and `ServerError` (the latter has `bodyText` but no parsed body).

**Link chain** (requests go top to bottom; responses come back bottom to top):

| # | Link | Role |
| --- | --- | --- |
| 1 | `requestId` | sets a UUID once per logical operation, so it stays stable across retries |
| 2 | `authRecovery` (ErrorLink) | `expired` → single-flight refresh, one retry. `no_account` → `ensureSession`, one retry (context flags stop recursion). `revoked`/`account_deleted` → `onSignedOut` |
| 3 | `retry` (RetryLink) | follows `operationPolicies[name]`. Delay: `extra.retry_after` for `rate_limited`, otherwise full-jitter exponential `min(8000, 500·2^n)`; capped at 30 s |
| 4 | `errorsAsFailures` | turns retryable codes (`rate_limited`, `service_unavailable`) into failures, and parses non-2xx GraphQL bodies |
| 5 | `headers` | First checks that `auth().currentUser.uid` equals this client's `expectedUid`. If not, it fails locally with `identity_changed` and sends nothing. Then sets `Authorization`, `X-Request-Id`, `X-App-Version`, `X-Firebase-AppCheck`. Re-runs on every attempt, so a refreshed token is used |
| 6 | `persistedQuery` (PersistedQueryLink) | Preview and production only (`env().persistedQueries`): sends the document's id, never its text, also after a miss. A document with no id fails locally with `document_not_listed` and sends nothing. (Amended 2026-12-22, B8) |
| 7 | `HttpLink` | one POST per attempt |

**Operation policy registry:** every generated operation has `{unknownOutcomeRetry, maxAttempts}`, and a CI test fails if any mutation lacks an entry.

| Operation | Retry when the outcome is unknown | Basis |
| --- | --- | --- |
| Queries | yes (4 attempts) | reads |
| `swipeRecordBatch` / B3 operation | Apollo: 1 attempt; the flusher retries durably | per-user unique `clientEventId` |
| `checkoutStart` | yes, same key | same intent returns the same attempt |
| `checkoutConfirm`, `checkoutCancel` | yes, same `attemptId` | idempotent per attempt (B21) |
| `cartSetQuantity`, `cartRemove`, `addressSave` with id, `addressDelete`, `startSession`, `completeSignUp`, `closetRename`, `closetDelete` | yes | absolute, or safe to repeat |
| `cartAdd`, `addressSave` without id, `orderCancel`, `returnRequest`, `accountDelete` | **no** | not safe to repeat. On an unknown outcome, refetch and let the person decide. An existing cart line uses `cartSetQuantity` instead |

`returnRequest` is not resent: when its answer is lost, the return screen reads the order again and treats `RETURN_REQUESTED` as done. `accountDelete` is not resent either. Core anonymises the account in one transaction, then, as a best effort after the commit, sets a revocation floor and drops the cached identity. So a resend with the same token is normally refused `revoked` and one with a newer token `account_deleted`; if both Redis writes failed, a same-token resend could even answer `true` again, since Core skips a row already deleted. The app asks `AccountProbe` instead, whose `me` loads the row and so sees the deletion either way, and treats both refusals as deleted (section 9). `closetRename` sets an absolute name, and `closetDelete` of a closet that is already gone does nothing and answers true, so both are safe to repeat.

Idempotency keys are **variables** created and persisted by use cases before sending. Links never create or change them.

Auth-refresh retries are safe for every operation: Core rejects the token before any resolver runs.

---

## 11. Checkout (B21 two-step attempt)

**Why:** today's `orderPlace` places whatever the cart holds when the request executes, and stores nothing when it fails. So a delayed request can order a cart that changed after the person confirmed, or revive an attempt the app treated as failed. No client rule can prevent this. The app therefore uses B21 and never calls `orderPlace`.

### 11.1 B21 contract [Proposed; nothing exists today]

**Table `CheckoutAttempt`:**

| Column | Meaning |
| --- | --- |
| `id` | server UUID; also the idempotency key for confirm |
| `customer` | owner (PROTECT) |
| `idempotency_key` | client key that makes start safe to repeat |
| `intent_hash` | identifies the confirmed intent |
| `snapshot` | lines with variant, quantity, unit price, vendor, commission and product version; per-vendor subtotal, delivery fee and total; address snapshot; method; note |
| `status` | `open`, or one of the terminal states `committed`, `rejected`, `cancelled`, `expired` |
| `reason`, `reason_extra` | why it ended |
| `checkout_group_id` | links the orders |
| `created_at`, `expires_at` (30 min TTL), `decided_at` | lifetime |

Constraints:
- `UNIQUE(customer, idempotency_key)`.
- A partial unique index allowing **one `open` attempt per customer**.
- Terminal states require `decided_at`.
- Orders store `idempotency_key = attempt.id`, so the existing unique constraint on `Order` still blocks a double commit.

**API:**

| Operation | Contract |
| --- | --- |
| `checkoutStart(input {addressId, paymentMethod, note}, idempotencyKey)` | Locks the user row.<br>• The same key with the same intent returns the existing attempt; the same key with a different intent raises `idempotency_conflict` with `extra.attemptId`.<br>• Validates the address, serviceability, payment method and cart; prices it on the server.<br>• Supersedes any other `open` attempt (status `cancelled`, reason `superseded`).<br>• Stores the snapshot and returns the quote.<br>• Never creates orders and never reserves stock. |
| `checkoutConfirm(attemptId)` | Locks the user row, then the attempt.<br>• `committed`: returns the same orders.<br>• Terminal: raises `attempt_closed` with the stored reason, every time.<br>• `open` and expired: marks it `expired`, then raises.<br>• `open`: locks the cart and compares it **exactly** to the snapshot (`cart_changed`); compares prices (`price_changed`); checks vendor and serviceability; locks and checks stock (`stock_unavailable`). Any failure is persisted as terminal **before** the error is returned. Otherwise it creates the orders from the snapshot, reserves stock, removes the snapshot lines and sets `committed`. |
| `checkoutCancel(attemptId)` | **The fence.** `open` becomes `cancelled`. A terminal attempt is returned unchanged, and a `committed` one comes back with its orders. |
| `checkoutAttempt(id)`, `checkoutAttemptByKey(key)` | Read-only status lookups, filtered by owner; null if missing or not yours (this absorbs B18). |
| `CheckoutAttempt` type | `id, status, reason, reasonExtra, expiresAt, lines {product, variant, quantity, unitPricePaise}, groups {vendor, subtotalPaise, deliveryFeePaise, totalPaise}, totalPaise, paymentMethod, deliveryAddress {recipientName, line1, city, pincode}` (the attempt's own snapshot, shown on the review screen), `orders` (empty unless `committed`) |

**Statuses and reasons (one vocabulary for server and client):**
- Status `open`.
- Terminal statuses `committed`, `rejected`, `cancelled`, `expired`.
- Supersession is **not** a separate status. It is status `cancelled` with reason `superseded`. A customer's cancel is `cancelled` with reason `cancelled_by_customer`.
- Rejection reasons: `cart_changed`, `price_changed`, `stock_unavailable`, `not_serviceable`, `vendor_not_approved`.
- Expiry is status `expired` with reason `expired`.

**`idempotency_conflict`:** returned by `checkoutStart` when the key already has an attempt with a different intent. Its `extra.attemptId` names that existing attempt, which the client must resolve before using a new key (section 11.2).

**`attempt_closed`:** returned by `checkoutConfirm` for a terminal attempt. It carries `extra.attemptId`, `extra.status` and `extra.reason`, which are the stored values and never change.

**Concurrency:** every write takes the user lock, then the attempt lock. Two confirms of one attempt, or a confirm racing a cancel, are therefore serialised. The partial index and the `Order` unique constraint are the last line of defence.

**Expiry:** confirm checks `expires_at` itself, and a beat task marks stale attempts `expired`.

**`orderPlace`** stays in Core unchanged; whether to remove it later is decision U15.

### 11.2 Client checkout state

**Who owns what:**

| Owner | Holds |
| --- | --- |
| **Core (authoritative)** | the snapshot (lines, prices, totals, address snapshot, payment method), the status and reason, and the orders. The client never reconstructs these |
| **Client `checkout_attempt` row (minimal pointer)** | `startKey` (UUID), `attemptId` (UUID, once known), `phase`, `updatedAt`. Nothing else: no address, lines, prices, totals, quote or note |

The quote shown on the review and "Finishing your order" screens is always read from Core, from `checkoutStart`'s result or `checkoutAttempt(id)`, and is held in memory only.

Every phase change is one SQLite transaction, committed **before** the network call it describes.

**Phases:**

| Phase | Meaning | Next |
| --- | --- | --- |
| `idle` | no attempt | `starting` |
| `starting` | `checkoutStart(startKey)` sent | `open`, `idle` (business error: nothing was stored), `reconciling` (no response) |
| `open` | `attemptId` known; review shows Core's quote | `confirming`, `cancelling` |
| `confirming` | `checkoutConfirm(attemptId)` sent | `committed`, `closed`, `reconciling` (no response) |
| `cancelling` | `checkoutCancel(attemptId)` sent | `closed`, `committed`, `reconciling` (no response) |
| `reconciling` | outcome unknown; ask Core | see the reconciliation table |
| `committed` | orders known | result screen, then `idle` |
| `closed` | terminal non-commit; status and reason as Core reported them | explain, then `idle` |

**Reconciliation with Core.** It runs on launch whenever the phase is not `idle`, on foreground and network regained while `reconciling`, and after `attempt_closed`. Core's answer always replaces the local phase. (Not built as of 2026-12-25: the network-regained run. The app has no connectivity listener; the backoff and the foreground cover it.)

| Core says (`checkoutAttempt(attemptId)`, or `checkoutAttemptByKey(startKey)` if `attemptId` is unknown) | Client action |
| --- | --- |
| not found (by key) | the start never reached Core and never will commit. Clear to `idle`. A late start can at most create an `open` attempt, which expires or is superseded and can never commit without a confirm carrying its id |
| `open`, and the last phase was `confirming` | resend `checkoutConfirm(attemptId)` automatically, with backoff. Safe: it can only commit this snapshot |
| `open`, and the last phase was `starting`/`open`/`cancelling` | show the review again with the quote from Core (for `cancelling`: resend `checkoutCancel`) |
| `committed` | `committed`: show the orders, evict the cached orders list, refetch the cart |
| `rejected` / `cancelled` / `expired` | `closed` with the reason; refetch the cart from the network |
| a network failure on the lookup | stay in `reconciling`; retry with backoff |

**Rules:**
1. **No new `startKey` until the previous attempt is terminal.** From `open` or `reconciling`, the app first calls `checkoutCancel(attemptId)`, the fence. If that returns `committed`, the person is told their earlier order went through.
2. **`idempotency_conflict` recovery.** A start resent with the same key after the cart changed returns the conflict with `extra.attemptId`.
   - The client records that `attemptId`, then calls `checkoutCancel(attemptId)`.
   - `cancelled` (or another terminal state): only now create a new `startKey`, and start again.
   - `committed`: the earlier order went through; show it, and create no new start.
   - Core's own supersession on start is a second safety net, not the primary path.
3. **`attempt_closed`** is the server's final word. The client stores `closed` with `extra.status`/`extra.reason` and refetches the cart from the network, because a `cart_changed` or `stock_unavailable` cart is shown fresh. It never resends that attempt.
4. **Leaving checkout does nothing to the attempt.** While `reconciling` after a confirm, the app shows "Finishing your order…" with a **"Stop this order"** button (`checkoutCancel`). It says "stopped" only if Core returns `cancelled`.
5. **Cart edits are always allowed:** a mismatch can only end a pending confirm as `rejected` / `cart_changed`.
6. **Sign-out during checkout:** section 9. The pointer stays in that user's own database and is reconciled the next time they sign in.
7. **A quote left on review is checked against the bag.** Opening the review again, a quote whose sizes or numbers differ from the bag on the phone is replaced by a new one (rule 1 first).

(Amended 2026-12-17, P4.) **The stored phase is never `reconciling`.** The pointer keeps the last request sent (`starting`, `open`, `confirming`, `cancelling`) or the known end (`committed`, `closed`), because the reconciliation table needs that last request. `reconciling` is the state shown while Core is asked, and any stored phase other than `idle` is reconciled when the app opens. Unknown outcomes are asked about again with full-jitter backoff (1 s base, 30 s cap), never in a tight loop. A pointer already `committed` when the app opens is shown as the earlier order ("Your earlier order went through"), never as one just placed.

**Gate cases (P4), defined 2026-12-17:**

| Case | Situation | Must end as |
| --- | --- | --- |
| T1 | A normal order | One order; each phase written before its request |
| T2 | The answer to the confirm is lost, or the confirm never reaches Core | Core is asked; exactly one order |
| T3 | The ID token expires during the confirm | Checked on the device, not in the simulator |
| T4 | The bag is changed elsewhere before the confirm runs | No order; `closed` with `cart_changed`; the bag refetched; never resent |
| T5 | Stop this order while the outcome is unknown | "Stopped" only when Core answers `cancelled`; an order already placed is shown |
| T6 | `idempotency_conflict` on start | The named attempt is fenced, then a new key; if it had placed an order, that order is shown and nothing new starts |
| T7 | The app closes, or the person signs out, mid-confirm | The pointer stays; on opening, Core is asked and the true outcome shown |

---

## 12. Swipe engine and event delivery (B3 required)

**Pipeline**
1. The gesture runs on the UI thread. `classifySwipe` decides LIKE, DISLIKE or CART (SAVE is disabled in the MVP).
2. On fly-off, `scheduleOnRN(commit)` makes one React update.
3. The event is created: `clientEventId` (UUID, created once), product, action, `slateId`, position and dwell, each clamped to Core's bounds.
4. It is inserted into `swipe_events` in one synchronous SQLite transaction before the next card becomes active.
5. An up-swipe that adds to the bag is held: the card leaves at once and `cartAdd` runs behind it. Its event is created with the position and dwell from when the card left, and inserted only once `cartAdd` succeeds. A refused add puts the card back on top with the reason; a dropped deck or another identity discards it. (Amended 2026-12-13: the card used to wait in place for Core's answer, a visible pause on every add.)

**Event states** (column `state`, indexed). Every state is a row in `swipe_events`, so outcomes stay distinguishable:

| State | Kind | Meaning |
| --- | --- | --- |
| `pending` | open | stored, not yet sent |
| `in_flight` | open | in the current batch (`batch_id`, `attempts`) |
| `retryable` | open | last send failed; `next_attempt_at` set |
| `recorded` | final | Core stored it (`RECORDED`, or `DUPLICATE` of this same event) |
| `skipped` | final | Core processed it but **did not store it**: the product is unknown, hidden or the vendor is blocked (`SKIPPED`) |
| `rejected` | final | Core refused this event alone (`INVALID`, with `code` and `field`) |

**Retention of final rows:**
- `recorded` and `skipped` rows keep only `clientEventId`, `productId`, `action`, `state` and `decided_at`. They are purged after 24 hours, which is long enough for the "Saving…" UI and the counters.
- `rejected` rows form the dead-letter list (at most 200) and are reported individually.
- Open rows are never purged.

**B3 per-event acknowledgement** [Proposed; required before the MVP release]
- **Operation:** `swipeEventsRecord(inputs: [SwipeInput!]!): SwipeBatchResult!` (name proposed). It returns `results: [{clientEventId, status, code?, field?}]`, one per input in the same order.
- **Core behaviour:**
  - Validates **every** input before writing; schema-level errors still fail the whole request.
  - Records each valid event in its own transaction, keeping today's semantics.
  - Reports a status for each event.
  - Rate limiting stays per batch and refuses before any write.
  - `swipeRecordBatch` stays for compatibility.
- **Statuses and client actions:**

| Status | Meaning | Client state | User experience | Monitoring |
| --- | --- | --- | --- | --- |
| `RECORDED` | stored | `recorded` | a LIKE appears in Liked after the refetch | counter `swipe.recorded` |
| `DUPLICATE` | this `clientEventId` was already stored, by an earlier send of the same event | `recorded` | same as `RECORDED` | counter `swipe.duplicate`; a rising rate signals lost responses |
| `SKIPPED` | processed, **not stored** (product unknown, hidden or vendor blocked) | `skipped` | **never shown as liked or carted.** Removed from the "Saving…" row. If the person is on the Liked tab: a quiet note, "One item is no longer available". Their action did not take effect, and the app does not pretend it did | counter `swipe.skipped`, tagged by action |
| `INVALID` | refused for this event alone (`code`, `field`) | `rejected` (dead-letter) | removed from "Saving…", never shown as liked | Sentry event per occurrence (a client bug) |

**What B3 must return (backend work, unchanged in substance from 3.3):**
- A result for every input, with `SKIPPED` distinct from `RECORDED`.
- A `DUPLICATE` returned only when the stored event has the same `clientEventId`.
- B3 must **not** fold `SKIPPED` into success; the app depends on the difference.

- **Result-handling rules:**
  - A result missing for an id, or an unknown status, is a protocol error: those events become `retryable`, and the batch is reported.
  - A whole-request failure (network, 5xx, `rate_limited`, `service_unavailable`) makes the batch `retryable`, with backoff or `retry_after`.
  - `unauthenticated` is handled by the link chain.
- **What the per-event result settles:** partial success is exact, and nothing is resent once Core has given a result. Bisection is not needed and is **not built**.
- **Interim:** until B3 is deployed, the P2 build runs against an MSW simulator of the B3 schema. There is no release on `swipeRecordBatch`.

**Invariants**
- No event leaves an open state without a per-event result.
- A product counts as liked only through Core's `likedProducts`, never from local state.
- `clientEventId` and the event's content never change.
- One batch is in flight per identity.
- Every uid has its own database, so batches can never mix uids.
- Whenever a uid's database is opened, its `in_flight` rows become `retryable`. They are sent only with that uid's token.
- No silent discard. The only loss paths are reported, each with a count:
  - a key-loss wipe;
  - an abandoned guest's unsent events after the account-switch flush window (ADR 0009);
  - expiry of a signed-out user's database after 30 days.

**Capacity**
- Offline growth is limited to the cards already loaded (about 20).
- Soft limit: 500 unacknowledged events pause feed refills, which resume below 250. The deck shows "Saving your swipes…", and Sentry is alerted.
- Hard limit: at 5,000 the deck refuses new swipes visibly. Nothing is dropped.
- Dead-letter: at most 200 `rejected` rows. Pruning removes only those, each one reported. Capacity limits count open rows only.

**Flushing**
- Triggers: 5 pending, 3 s idle, app to background, network regained, sign-out (best-effort, 5 s). (Not built as of 2026-12-25: a trigger on network regained; a failed send is retried with backoff.)
- Batches of up to 50, oldest first.
- Backoff starts at 1 s with full jitter and is capped at 5 min.

**Up-swipe (CART)**
- **Customer:** the size picked on the card → `cartAdd`; no size picked → the card snaps back with "Pick a size first". A size shown as a chip must be picked even when it is the only one, so unpicking it means no size; only a product with no size at all (one variant without a size) is added unasked. (Amended 2026-12-14: was "single variant → `cartAdd`; several → a size sheet", which let an unpicked only size be added.) The CART event is queued only after `cartAdd` succeeds, so the cart line, not the swipe event, is what the person sees. A `SKIPPED` CART event does not touch the cart. For a non-buyable item, the event is queued after the brand link is opened.
- **Guest:** the card snaps back, no event is recorded, and the join sheet opens. The intent is kept in memory and resumed by `upgradeGuestAccount`; it is lost if the app is killed.

**Feed independence**
- The feed fetch never waits for the flush, but a flush is triggered (not awaited) before each fetch.
- `slateFilter` removes products with an open row in `swipe_events`, products already in the deck, and products seen this session. (Amended 2026-12-13: final rows are no longer filtered. Core already leaves out every swipe it has recorded, and after `feedRestart` it shows them again on purpose, which a 24-hour local filter would undo.) (Amended 2026-12-15: it also removes products whose swipe Core answered at or after the moment the slate was asked for. Core may have picked the slate before it recorded them, which a device run showed after reopening with queued swipes. Swipes answered before the request stay Core's to leave out, so feedRestart still brings them back.)
- If fewer than 4 cards remain, fetch again, at most 2 extra calls.
- An empty slate shows the "seen everything" state.
- A deck out of focus (a store deck under Discover, or the reverse) fetches nothing; it loads what it skipped once it is in front again.
- Start swiping again restarts Core's whole feed (redesign decision D8), so every deck starts over: the others once they are in front.

---

## 13. Legacy migration (first launch over the live app)

- **No Firebase UID continuity:** the legacy app had no Firebase auth. Every user starts as a new guest.
- **Default per ADR 0009: no import.** If U12 finds real users who must keep their data, that is B17, a separate backend project.
- **`legacyCleanup.ts` runs once, before the session starts.** It keeps `@react-native-async-storage/async-storage` for this purpose only.
  1. Read `tutorialCompleted`.
  2. Remove `persist:root`, `user_cart`, `FCMToken1`/`FCMToken`/`fcmToken`, `tutorialCompleted`, `tutorialSeen`, `hasShownDynamicIsland`, and the default MMKV instance's `seen_ids`.
  3. Set `legacyCleanupDone` in prefs.

  No legacy personal data is read. The new app uses only named MMKV instances. On that first launch the app draws nothing and keeps the splash screen until the cleanup has finished.
- **One-time notice,** shown only when legacy data was found: "Shazlo has a new sign-in system. Accounts from earlier versions are not carried over, so please sign up again. Orders, addresses, likes and closets from the old version are not available in this version." The final wording depends on U12 and U14. It is a dialog over the first screen (`application/LegacyNotice.tsx`), owed until the person closes it.
- **Rollback:** Play cannot downgrade a binary. Rollback means halting the staged rollout, then fixing forward or shipping an EAS Update for JavaScript-only faults. The legacy backend keeps serving old app versions until `minAppVersion` (B1) is raised.
- **Host routing between legacy and Core** on `api.shazlo.store`: decision U13, settled before staging.

---

## 14. Security

| Area | Measures | MVP status |
| --- | --- | --- |
| Authorization | Core enforces ownership on every query (not-found looks the same for "missing" and "not yours"). Role comes from the database. The client treats its role only as a UI hint. Money, stock and status are never trusted from cache | Exists in Core [Verified]. Client rules are in sections 8–11 |
| App Check | 1. Acquisition (P0 spike). 2. A header on every request. 3. **B7a monitor:** Core verifies and logs, refusing nothing. 4. **B7b enforce:** refuse a missing or invalid token on `startSession` and on every mutation, first with a 7-day monitor, then enforce once ≥ 99% of requests are valid. Debug tokens only in development | **B7a required before closed testing. B7b required before the production rollout passes 10%.** Until B7b, the API is **not** App-Check protected |
| Rate limiting | Core's per-uid and per-IP rules [Verified]. The client honours `retry_after` and never retries in a tight loop. Proposed (B22): a per-IP limit on `feed`, and a per-uid limit on B21 operations | B22 required before release |
| GraphQL protection | Depth 10, aliases 15, introspection off [Verified]. **B8: persisted-query allow-list** in production (documents come from codegen's manifest), plus a request body size limit | **B8 required before release** (`docs/05` requires it) |
| Account and cache isolation | A database file and key per uid; one open at a time, uid-checked on open. A new Apollo client per identity, with the old one stopped. The headers link refuses to send when the current uid differs from `expectedUid`. The flusher is bound to one uid. The snapshot is deleted at sign-out. No personal data in prefs. Sentry user id = hash of the uid. Exact sequences in section 9 | Design. Tested in P1 and P2 |
| Secrets and credentials | No token storage. Production Firebase config only in the production profile, through an EAS secret file. Development and preview use the dev Firebase project (U7). Keystore never in git | P0 |
| Device data | Section 7. Tier A: SQLCipher-encrypted per-user database. Tier B: snapshot disabled; the queue and the checkout pointer are protected by the OS (sandbox, file-based encryption), `allowBackup: false` and retention rules, and declared in data safety; needs U16. Canary check and wipe on key loss | P0 spike 4 decides the tier |
| Transport | HTTPS only outside development; no certificate pinning in v1 | |
| Shop links | `externalUrl` is scraped, and Core stores it without checking it. (Added 2026-12-24.) Amended the same day, by the user's decision: the app no longer asks for it, offers it or opens it; a piece Core does not sell says it cannot be added to the bag | Built |
| Logging | Sentry `beforeSend` drops headers, variables, emails, phones and tokens. No personal data in breadcrumbs | P0 |

---

## 15. Image delivery

- Image URLs pass through from Core. **[Open, P0]** which hosts serve them.
- On Cloudinary URLs, the app requests `w_{screenWidth × min(pixelRatio, 2)},c_limit,q_auto,f_auto`. Whether the format negotiation produces WebP or AVIF is checked in P2. (Not built as of 2026-12-25: every image is loaded at the URL Core gives.)
- Placeholders are a neutral skeleton until B5 (image metadata) exists, which is post-MVP.
- Images use `memory-disk` caching with `recyclingKey = product id`, and the memory cache is cleared on a low-memory warning. (The clearing is not built as of 2026-12-25.)
- Prefetch starts with the next 3 cards' first image plus every image of the top card. The window size is benchmarked (3/6/10) in P2. **[Open]** whether a prefetch can be cancelled.
- A failed image is retried once, then replaced by a fallback tile; the card can still be swiped. (The retry and the tile are not built as of 2026-12-25: the card can be swiped, with an empty photo.)
- Only 3 cards are mounted at a time.

---

## 16. Performance budgets (targets to measure on the reference device, U8)

| Budget | Target | Measured by |
| --- | --- | --- |
| Swipe frames | no frame over 16.7 ms across 50 swipes | Perfetto trace |
| Deck renders during a drag | 0 | render counter in dev |
| Swipe commit (SQLite insert) | ≤ 5 ms p95 on the JavaScript thread | timing in dev build |
| Cold start to first card (warm cache, Wi-Fi) | ≤ 2.5 s | Sentry app start |
| Memory over 200 swipes | no upward trend | Android Studio profiler |
| Swipe loss / duplicate orders | 0 / 0 | P2 and P4 failure tests with Core counts |
| Crash-free sessions | ≥ 99.5% | Sentry release health |

---

## 17. Phases and mandatory gates (MVP = P0–P5)

**Gates that apply to every phase:**
- CI green: codegen drift check, `tsc`, ESLint boundaries, Prettier, Jest with coverage on `domain/`, `infrastructure/graphql`, `application/` and `session/`, `expo-doctor`, and the bundle export.
- Checks recorded in the PR.
- A preview build installed from the Play internal track.
- A phase is complete only when every listed check has **run and passed**.

**Core work runs in parallel**, as separate Core changes. Each meets Core's own CI, with tests that fail first:
- **B3** before P2's device gate.
- **B2** before P2's Liked gate.
- **B21** before P4's device gate.
- **B1** before P4 (payment methods) and P5 (`minAppVersion`).
- **B7a**, **B8** and **B22** before P5.
- **B9** only if P1 confirms the problem.

| Phase | Implementation | Tests (must pass) | Security | Performance | Staging / release gate |
| --- | --- | --- | --- | --- | --- |
| **P0 Foundation** | Scaffold; boundaries lint; codegen; link chain; error decoder; policy registry; per-user SQLite with migrations, key and canary; MMKV prefs; legacy cleanup; Sentry; design tokens; CI | Decoder handles 200 and non-2xx bodies; registry complete; retries capped; request id stable; single refresh; no recursion; canary wipe; legacy cleanup | `allowBackup: false`; per-variant Firebase; Sentry scrubbing | — | **Nine spikes on the device:** 1 SDK 58 build · 2 RN Firebase anonymous, email and Google + `startSession` · 3 App Check token · 4 Apollo 4 + `expo-sqlite` with SQLCipher: an encrypted database opens with the SecureStore key; the snapshot restores after a kill; the file is unreadable without the key. **This decides Tier A or B** (section 7) · 5 Reanimated/RNGH pan at 60 fps · 6 production AAB signed with the existing upload key **accepted on Play internal** · 7 Core error HTTP status probe · 8 token refresh on device · 9 install over a legacy release APK |
| **P1 Auth** | Session state machine; guest start; email and Google; sign-out; deletion; join sheet; onboarding; legacy notice | Every transition; sign-up error paths; Unit: each sequence in section 9, including flush-before-`signInWithCredential`, client stop, the snapshot deleted at sign-out, and `identity_changed` refusal when the uids differ. Maestro: `guest-start`, `email-sign-in`, `account-switch-isolation` (A's cache, database rows and queued events are never visible to or sent as B), `sign-out-with-pending-swipes` (they are sent later only as the original user) | Isolation test; deletion removes the database file and key | Cold start measured | Device: real verification email; Google link on a guest; returning user; guest deletion after 5+ minutes (decides B9); token expiry mid-request |
| **P2 Swipe engine, feed, product detail, liked** | Queue state machine, repository, flusher (B3); slate filter; deck; product detail; Liked tab (B2) | Invariants; every per-event status mapped to its state (`recorded`, `skipped`, `rejected`); a `SKIPPED` LIKE is never shown as liked and is removed from "Saving…"; a missing result is retryable; capacity limits count open rows only; final-row purge after 24 h; guest up-swipe; CART after `cartAdd` only; counters emitted per status. Maestro `kill-with-pending-swipes` (Core count matches), `offline-then-online`, `background-flush` | Queue rows hold behavioural data only (no names, contacts or addresses), stored under the section 7 tier; events are sent only with the owner's token | Perfetto 60 fps; 0 renders during drag; SQLite commit ≤ 5 ms; prefetch benchmark | Device run **against Core with B3 and B2 deployed** |
| **P3 Cart and addresses** | Cart screen, quantity, remove, size sheet; address CRUD and serviceability. (Amended 2026-12-17: another size of a bag piece added from its card; product sharing) | `cartAdd` never auto-retried; optimistic quantity reconciles and rolls back; address validation; Maestro `cart`, `address` | Addresses never persisted | — | Device |
| **P4 Checkout and orders** | `completeCheckout` (B21), review, result, orders list and detail, cancel | Client phases and the reconciliation table (every row); `idempotency_conflict` → cancel the named attempt, then a new key, and a `committed` answer shows the earlier order; `attempt_closed` → `closed` plus a cart refetch, never resent; the `checkout_attempt` row holds only `startKey`, `attemptId`, `phase` and `updatedAt` (schema test); fence before a new key; truthful "Stop"; sign-out during `reconciling` keeps the pointer; MSW B21 simulator for T1, T2, T4–T7 (amended 2026-12-17: a pretend B21 Core behind a fake `fetch` under the real Apollo client, `src/test/b21Simulator.ts`, instead of MSW: the same cases, no new package; the cases are defined in section 11.2); Maestro `checkout-cod`, `checkout-out-of-stock`, `checkout-cart-changed-elsewhere`, `token-expiry-during-confirm`, `order-cancel` | Ownership: another customer's attempt is `not_found` | — | Device **against Core with B21**, through a proxy that delays or drops responses: delayed confirm after a cart edit gives no order; lost confirm response gives exactly one order; Stop during unknown; expiry. Core order counts checked |
| **P4b Closets and sharing** (added 2026-12-16) | Closets tab, closet detail, new closet, save to closet (down-swipe, from the bag and Liked), remove, add a closet to the bag; invite by link, join from the link, leave, who added what; App Links for invite links and for product links (`/p/`, amended 2026-12-17). (Decided 2026-12-17: a down-swipe whose Save to closet sheet is closed unsaved brings the card back, and the swipe is recorded as SAVE only once Core saved it; adding a closet's pieces to the bag asks sizes in a sheet first; the Android App Links settings come in P4b with a new development build; a closet offers Leave only, since Core has no rename or delete yet (requested from the Core session); covers are drawn from the pieces' photos, as `Closet` has no cover field. Built 2026-12-17: invite tokens are blanked in logs and Sentry breadcrumbs wherever a `/c/<token>` path appears; the invite shows no members' initials, as Core's preview gives only the inviter's first name) | Save and remove reconcile with Core's answer; a join link for a closet already joined, an expired or revoked invite, and a full closet each say so; invite tokens are never logged; Maestro `closet-save`, `closet-share-join` | Only members see a closet; invite links carry a token only, no names | — | Device: an invite link opens the app on a second phone and joins; the link opens the website when the app is not installed |
| **P5 Hardening and Android release** | Accessibility pass; empty, error and offline states; forced-update gate (B1) (built 2026-12-24: `application/updateCheck.ts` asks Core for `minAppVersion` at launch, and at most once an hour when the app comes back to the front, through its own client with no identity, so a session that cannot start does not hide it; `UpdateGate` covers the whole app with Update Shazlo while this version is older; no signal or an unreadable minimum blocks nobody); runbooks; store listing; data-safety form | Full Maestro suite **on staging**; a 30-minute exploratory session on 2 devices | Security review (section 14 checklist); B7a monitoring live; B8 enforced; B22 deployed; dependency audit | All of section 16 re-measured on the reference device | Staging Core with prod-like config and the dev Firebase project. Internal → closed testing → production 10% → 50% → 100%. Advance only at crash-free ≥ 99.5%, no new high-severity issues for 48 h, and **B7b enforced before going beyond 10%** |

Post-MVP phases, in priority order: P6 push, deep links beyond closet invites, filters, returns. (Amended 2026-12-16: closets and invites moved into the MVP as P4b.) P7 online payments (Razorpay sandbox first). P8 iOS.

---

## 18. Backend dependency register

**MVP blockers**

| ID | Change [Proposed] | Why | Exists today | Needed by |
| --- | --- | --- | --- | --- |
| B21 | Checkout attempt binding and terminal outcomes (section 11.1), including the `CheckoutAttempt` type with its snapshot fields, the single status vocabulary (supersession = `cancelled` + `superseded`), `extra.attemptId` on `idempotency_conflict` and `attempt_closed`, and lookup by key | stops a modified cart being ordered, attempts being revived, and duplicates; lets the client reconcile | no | P4 device gate |
| B3 | Per-event swipe results (section 12): a result per input; `SKIPPED` distinct from `RECORDED`; `DUPLICATE` only for the same `clientEventId` | exact acknowledgement; truthful liked state; monitoring | no (`Boolean!`, partial commits, skips silent) | P2 device gate |
| B2 | `likedProducts(cursor, limit)`: products whose latest swipe by this user is LIKE **and** which are currently visible (the same visibility rule as `product`) | Liked tab shows only real, available likes | no | P2 |
| B1 | `publicConfig`: `paymentMethods`, `minAppVersion`, `termsVersion`, `privacyVersion` (`onlinePaymentsEnabled` too) | review screen offers only accepted methods; forced update; consent versions | only `signInMethods` | P1 (consent; hard-coded until then), P4, P5 |
| B7a | App Check verification, monitor mode | measure before enforcing | no | before closed testing |
| B7b | App Check enforcement on `startSession` and mutations | abuse control | no | before rollout passes 10% |
| B8 | Persisted-query allow-list in production, plus a body size limit | `docs/05` requirement; GraphQL surface reduction | Core's half built (#116, ADR 0011); the app sends ids since 2026-12-22. Each release still copies its list into Core first (section 20) | P5 |
| B22 | Rate limits: `feed` per IP; B21 operations per uid | abuse control on new and anonymous paths | partial | P5 |
| B9 | Guest deletion with an old `auth_time` (only if P1 confirms the problem) | Play requires working account deletion | `require_recent_sign_in` applies to everyone | P1 |
| B17 | Legacy user and data import (only if U12 says real users must keep data) | account continuity | no | before cutover |
| (number to assign; proposed 2026-12-12) | Keep Core in step when a Firebase user is deleted outside Core (Firebase console, Admin SDK, or Firebase's own clean-up of old anonymous users). Options to choose from: a Firebase Auth delete trigger (Cloud Function) that calls Core; a scheduled sweep that checks Core's `external_auth_id` values against Firebase and anonymises the rows whose user is gone; and, at minimum, in `completeSignUp`, when the email is held by a row whose Firebase user no longer exists, anonymise that row and continue. Until then, delete accounts only through Core (`accountDelete`), never in the Firebase console | Core finds users only by Firebase uid, so the old row keeps the email: the person can never sign up again with it (`email_taken`, seen in P1 device testing on 2026-12-10). Personal data also stays in Core after the identity is gone | no | before closed testing |

**Post-MVP:**
- B4 variant availability.
- B5 image metadata.
- B6 FCM channel id (needed for push).
- B10 merge Phase 6.
- B11 vendors.
- B12 `similarTo`.
- B13 `excludeProductIds`.
- B14 `cartAdd` key.
- B16 docs fixes.
- B19 HTTP status policy.
- B20 pin `orderPlace` key-first, only while `orderPlace` is kept.

B18 is part of B21; B15 is closed.

---

## 19. Risk register

| Risk | Likelihood | Impact | Mitigation | Validation | Owner |
| --- | --- | --- | --- | --- | --- |
| Core dependencies (B21, B3, B2, B8, B7) slip and block release | Medium | High | start Core work at app P0; MSW simulators of agreed schemas; phases gate only device sign-off | review at end of P1 | backend |
| Delayed checkout orders the wrong cart, or revives an attempt | Low with B21 | High | B21 exact snapshot, persisted terminal states, cancel fence | Core T1–T10; P4 device | backend |
| Duplicate orders | Low | High | idempotent confirm; one open attempt; `Order` unique constraint | Core T3, T6, T8; P4 device | backend/frontend |
| Swipe loss or duplication | Low | High | SQLite transactions; deletion only on a per-event result; stable ids | P2 kill tests with Core counts | frontend/backend |
| Upload key or versionCode mismatch | Medium | High | P0 spike 6 | AAB accepted on Play internal | infra |
| Native incompatibility (RN Firebase, App Check, SQLCipher, Apollo 4 on Hermes) | Medium | High | P0 spikes before any feature work; SQLCipher fallback = no personal data on device | P0 | frontend |
| App Check enforcement locks out real users | Medium | High | 7-day monitor; enforce at ≥ 99% valid; staged rollout | B7a metrics | backend |
| Account data visible to, or events sent as, the next user on a shared phone | Low | High | per-uid database and key; a new Apollo client per identity; `expectedUid` check in the headers link; uid-bound flusher; snapshot deleted at sign-out | P1 isolation and sign-out Maestro flows | frontend |
| SQLCipher unavailable in SDK 58 `expo-sqlite` | Medium | Medium | Tier B: snapshot off; minimal data under OS protection; U16 acceptance. **Closed 2026-12-15:** spike 4 passed on the device, Tier A | P0 spike 4 | frontend/product |
| Person believes an item was liked when Core skipped it | Low | Low | liked = `likedProducts` only; `SKIPPED` removed from "Saving…" with a note | P2 tests | frontend/backend |
| Legacy personal data left on devices | High today | Medium | one-time cleanup | P0 spike 9 | frontend |
| Legacy users expect their accounts | Unknown | High | U12; truthful notice; B17 if needed | discovery report | product/backend |
| One host for two backends | Medium | High | U13 before staging | staging rehearsal | infra |
| Low-end device memory and jank | Medium | Medium | 3 mounted cards; sized images; benchmarked prefetch | P2 profiler | frontend |
| Guests cannot delete their account | Medium | Medium | P1 test; B9 | P1 device | backend |
| A Firebase user deleted outside Core leaves its Core row: the email is blocked for any new sign-up, and personal data outlives the identity | Medium (support or testers deleting in the console; Firebase cleaning up old anonymous users) | High | delete only through `accountDelete`; the proposed sync item in section 18 | reproduce: delete in the Firebase console, sign up again with the same email | backend |
| OTA update reaches an incompatible binary | Low | High | fingerprint `runtimeVersion`; OTA for JavaScript only | EAS checks | infra |

---

## 20. Release and environments

| Variant | Package | Firebase | Core | Notes |
| --- | --- | --- | --- | --- |
| development | `com.shazlo.mobile.dev` | dev project | local, the laptop address the app loaded from (Metro's) on Core's port (amended 2026-12-13; was `adb reverse`) | cleartext allowed here only |
| preview | `com.shazlo.mobile.preview` | dev project | **staging** | Maestro and QA |
| production | `com.shazlo.mobile` | `shazlo-c3712` | `api.shazlo.store` (or the U13 host) | upload key imported into EAS |

Release rules:
- **versionCode:** stored remotely, set above the Play maximum (U1). versionName is `4.0.0`.
- **Binary vs OTA:** a binary release is needed for any native change. EAS Update is for JavaScript and assets only, and `runtimeVersion` uses the fingerprint policy.
- **Persisted documents, before every release** (added 2026-12-22, Core ADR 0011): a store build, or an EAS Update that changes any GraphQL document, works only once Core has its list. In this order:
  1. Copy `app-expo/src/infrastructure/graphql/gql/persisted-documents.json` to `shazlo-server/shazlo/api/persisted_documents/app-<version>-<label>.json`, where the label is `build<versionCode>` or `update-<git short sha>`. Add a new file; never change or remove an old one, because installed apps still send its ids.
  2. Merge it (Core's CI checks every document against the schema and production's limits) and deploy Core.
  3. Once Core is healthy, submit the build or publish the update.
  A forgotten step shows as `persisted_query_not_found` on that release's new operations; deploying the list fixes it, with no new build.
- **Redesign Phase C (2026-12-22) changes native code:** `userInterfaceStyle: 'automatic'`, `expo-system-ui`, `expo-splash-screen` and the embedded Roboto Mono. It needs a new development build (`npx expo run:android`, or `eas build --profile development --platform android`), and the splash is checked on a preview or release build. The fingerprint `runtimeVersion` changes, so no OTA update can carry it to an older binary. An older binary ignores the phone's dark setting, shows no splash and draws order numbers in the default font.
- **Rollback:** republish the previous update. A binary fault means halting the rollout and fixing forward.
- **Keys:** the keystore stays in the team password manager. Every SHA-1 and SHA-256 is registered in Firebase.

---

## 21. Architecture decision records (written to `app-expo/docs/adr/` on approval)

- **0001 Application layer, kept small.**
  - `application/` holds only the composition root, the lifecycle, legacy cleanup, and the three cross-feature use cases.
  - The session is a shared module that features may read.
  - Features never import each other or `application`.
- **0002 Apollo cache, transport and persistence.**
  - Apollo 4 is the only server-state manager, with the link chain and policy registry in section 10.
  - A selective, versioned, per-user snapshot in SQLite.
  - The invalidation rules in section 8.
  - Rejected: TanStack Query; `apollo3-cache-persist` (no Apollo 4 support); persisting the whole cache.
- **0003 Swipe event delivery.**
  - A SQLite outbox with explicit open states (`pending`, `in_flight`, `retryable`) and final states (`recorded`, `skipped`, `rejected`).
  - An event leaves the open states only on a per-event result from B3. A `SKIPPED` event is never shown as successful.
  - Sent only with the owning uid's token.
  - At-least-once delivery with idempotent ids; no silent discard; backpressure.
  - The feed never waits for the flush.
  - Rejected: an MMKV queue (no transactions); client bisection (replaced by B3).
- **0004 Authentication and session ownership.**
  - RN Firebase owns credentials, and the app stores no token.
  - Core's role is the authority; the session state machine is in section 9.
  - Guest data is limited to swipes.
  - Rejected: the Firebase JS SDK; a SecureStore token copy.
- **0005 Offline and local storage.**
  - SQLite per identity for durable data; MMKV for small preferences; SecureStore for database keys only.
  - The data classification in section 7. **Tier A** is SQLCipher. **Tier B** turns the snapshot off and keeps only the correctness data, under OS protection, with U16 acceptance.
  - Isolation: one database, one Apollo client and one flusher per identity; the sequences in section 9.
  - Only swipes are queued offline. Money and account writes are blocked while offline and are never replayed later without the person.
  - `allowBackup` is off.
- **0006 Checkout attempts.**
  - B21 two-step: start, then confirm, with cancel as the fence.
  - The snapshot is compared exactly under the locks; terminal states are persisted; one status vocabulary (supersession = `cancelled` + `superseded`).
  - The client stores only a pointer (`startKey`, `attemptId`, `phase`), and Core's state always wins on reconciliation.
  - Confirm is resent automatically only when Core reports `open` after a confirm.
  - `idempotency_conflict` is resolved by cancelling the named attempt first.
  - A new key only after a terminal outcome.
  - Rejected: client-only key rules on `orderPlace`; a cart version counter alone; B18 or B20 alone.

---

## 22. Decisions

**Blocking P0:**
- U1: the live Play commit and its versionCode.
- U7: a separate Firebase dev project.
- U8: the reference Android device.
- Keystore access.

**Decided by a P0 result:**
- U16: if spike 4 shows SQLCipher is unavailable, accept Tier B (snapshot off; the minimal queue and checkout pointer protected by Android only, and declared in data safety) before P1 continues.

**Blocking release:**
- The website publishes `assetlinks.json` for the app's release signing key, so closet invite links open the app (P4b; decided 2026-12-16), and product links too (amended 2026-12-17).
- The website shows a product at its share link, `/p/<name>--<id>`, for people without the app. Checked 2026-12-17: the website answers `/p/...` with a blank page.
- U12: real legacy users?
- U13: host routing.
- U14: privacy and retention wording.
- U15: B21 design A, the 30-minute TTL, and the future of `orderPlace`.
- U11: owners and dates for every Core blocker.

**Not blocking the MVP:**
- U2: Razorpay timing.
- U3: analytics.
- U4/U5: shops and discover.
- U6: iOS.
- U9: design refresh.
- U10: dropped features.

---

## 23. Consistency audit (revision 3.4)

| Check | Result |
| --- | --- |
| One server-state manager | Apollo only; zustand holds UI state; the snapshot is Apollo's own data |
| One owner of credentials | RN Firebase; SecureStore holds only database keys |
| Durable data has transactions | Swipe outbox and checkout attempt live in SQLite; MMKV holds only preferences |
| Account isolation | A database and key per uid, uid-checked on open; a new Apollo client per identity, with the old one stopped; `expectedUid` check before every send; uid-bound flusher; snapshot deleted at sign-out; exact sequences in section 9; nothing personal in prefs |
| Personal data claims | The per-user database is declared as personal data. Tier A encrypts it. Tier B removes the snapshot and needs U16. No section claims the database is free of personal data |
| Checkout vocabulary | One status set (`open`, `committed`, `rejected`, `cancelled`, `expired`) with reasons; supersession = `cancelled` + `superseded`; client phases (`idle`, `starting`, `open`, `confirming`, `cancelling`, `reconciling`, `committed`, `closed`) used the same way in sections 9, 11, 17 and 21 |
| Checkout local data | Pointer only (`startKey`, `attemptId`, `phase`, `updatedAt`); quotes and addresses held in memory from Core |
| Swipe outcomes | `recorded`, `skipped` and `rejected` are distinct states with distinct UX and counters; liked = `likedProducts` only |
| No unsafe retries | Policy registry is CI-checked; `cartAdd`, `addressSave` without id and `accountDelete` are never auto-retried |
| No swipe deletion without a per-event result | Holds by design (B3) |
| No order of an unconfirmed cart; no revival; no duplicates | Holds by design (B21) |
| App Check claims | Unprotected until B7b; enforcement gated by rollout stage |
| MVP scope matches phases | P0–P5 cover exactly section 2; deferred items are P6+ |
| Backend shown as existing only when it exists | Section 3 is verified; B-items are proposed |
| Superseded designs removed | The 3.1 key-reuse rules and bisection are gone, and recorded in the change log |
| Test results | **None claimed.** Every gate is "must pass" |

---

## 24. Change log

### Redesign Phase C, dark mode (2026-12-22)
1. **Theme (sections 4, 5, 6).** `AppThemeProvider` in `src/ui/theme` resolves Light, Dark or System; components read colours through `useColors`, `makeStyles` and `useWashes`. The static palettes are read only in `src/ui/tokens` and `src/ui/theme`, enforced by a `no-restricted-imports` rule. The deprecated `colors` and `washes` aliases are removed.
2. **Shell (section 6).** `application/ThemedNavigation.tsx` gives Expo Router the navigation theme, an explicit status bar per scheme and the root view's background; `application/tabBar.tsx` themes the tab bar and picks the dark Discover tiles.
3. **Native (sections 4, 20).** `userInterfaceStyle: 'automatic'`, `expo-system-ui`, `expo-splash-screen` and Roboto Mono. A new development build is required; no OTA update can carry it.
4. **Storage (section 7).** The prefs key `appearance.colorScheme`, a device setting kept across sign-out.

### 3.3 → 3.4 (final correction pass)
1. **SQLite encryption and privacy (sections 7, 14, 17, 21, 22).**
   - The per-user database is now explicitly classified as personal data, table by table.
   - Two tiers: **A** is SQLCipher, with everything persisted. **B** is the fallback: the snapshot is disabled, and only the swipe queue and the checkout pointer are kept, under Android protection, declared in data safety, and accepted through the new U16.
   - The false claim "no personal data" is removed. P0 spike 4 now decides the tier.
2. **Checkout state machine (11.1, 11.2).**
   - One status vocabulary; supersession is `cancelled` + `superseded`.
   - `idempotency_conflict` carries `attemptId` and is resolved by cancelling that attempt before any new key.
   - `attempt_closed` carries the stored status and reason, triggers a cart refetch, and is never resent.
   - A reconciliation table makes Core's state always win.
   - Client phases renamed for one consistent set (`reconciling` replaces `start_unknown` and `confirm_unknown`).
   - B21's guarantees are unchanged.
3. **Checkout local persistence (11.2, 7).**
   - The local row is a pointer only: `startKey`, `attemptId`, `phase`, `updatedAt`.
   - The quote and address are read from Core and held in memory.
   - `CheckoutAttempt` exposes the address snapshot for display (a B21 contract detail, backend work).
4. **Swipe acknowledgement (12, 8, 17).**
   - Final states `recorded`, `skipped` and `rejected` replace deletion, with a 24-hour retention, distinct UX and counters.
   - "Liked" comes only from Core's `likedProducts`. Unacknowledged LIKEs show as "Saving…", and a skipped LIKE is never shown as liked.
   - B3 must keep `SKIPPED` distinct.
   - B2 must return only visible products (backend contract clarified).
5. **Sign-out and account isolation (9, 8, 10, 14).**
   - A `leaving` session state, and exact sequences for sign-out, account switch, deletion and revocation.
   - Swipes are flushed only with the owner's token, before `signInWithCredential`.
   - One Apollo client per identity (the old one stopped); an `expectedUid` check in the headers link; a uid-bound flusher.
   - The snapshot is deleted at sign-out, and a database left behind is retained for 30 days.
6. Tests, risks, ADRs 0003/0005/0006, the register (B2, B3, B21 wording) and decisions (U16) updated to match. No new libraries, services or layers.

### 3.2 → 3.3

1. **Storage.** The swipe queue, checkout attempt and Apollo snapshot moved from encrypted MMKV to `expo-sqlite`, one file per identity, with transactions and an index on state. MMKV is kept only as an unencrypted preferences store. SecureStore holds only database keys. SQLCipher is checked in P0, and the fallback is no personal data on the device. (That fallback claim was wrong; corrected in 3.4 by the Tier A/B classification.)
2. **B3 is now mandatory before the MVP release.** Per-event statuses (RECORDED, DUPLICATE, SKIPPED, INVALID); missing results are retried. Bisection was removed from the design.
3. **B21 preserved** and condensed. The client state machine now persists through SQLite transactions. The superseded 3.1 checkout rules, their tests and the old ADR text were removed (history kept in this log).
4. **Application layer simplified.** A shared `session` module; `addProductToCart` became a cart hook; `joinClosetFromInvite` is deferred; the two coordinators merged into `lifecycle.ts`.
5. **Security.** App Check enforcement is now a release gate (B7a before closed testing, B7b before 10%). Persisted queries (B8) and new rate limits (B22) are release blockers. An authorization and isolation table was added.
6. **Apollo.** An explicit fetch-policy and invalidation table, liked-list handling for pending LIKEs, and the identity-change sequence.
7. **MVP scope defined** (section 2). Closets, invites, SAVE swipe, push, deep links, filters, returns, online payments, iOS and rewards are deferred. Account deletion, addresses and order cancel are in, with reasons given.
8. **Phases** re-cut into P0–P5 for the MVP, each with gates for implementation, tests, security, performance and staging/release. Post-MVP work is P6–P8.
9. **Register** split into MVP blockers and post-MVP items. B22 added; B6 moved to post-MVP with push.
10. **Risks and decisions** reconciled with the new scope.

---

## 25. Freeze verdict

**Unresolved decisions** (none of them changes the architecture):
- **Before P0:** U1 (live commit and versionCode), U7 (Firebase dev project), U8 (reference device), keystore access.
- **After P0 spike 4:** U16 (accept Tier B if SQLCipher is unavailable). Not needed: spike 4 passed on 2026-12-15, Tier A.
- **Before release:** U11 (owners and dates for B1–B3, B7a/b, B8, B9, B21, B22), U12 (real legacy users), U13 (host routing), U14 (privacy wording), U15 (B21 TTL and the future of `orderPlace`).

**Remaining risk is in execution, not design:**
- Core must deliver B3, B2 and B21 before their device gates.
- The native spikes must pass.
- App Check enforcement must be rolled out carefully.

**Verdict: freeze revision 3.4 and begin P0.** No critical architectural blocker remains.
- Later changes go through an ADR amendment only when a P0 spike or a Core contract forces one.
- Implementation starts once U1, U7, U8 and keystore access are in hand.
- Core work on B3, B2 and B21 should start at the same time.
