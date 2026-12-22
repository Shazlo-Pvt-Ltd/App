# P5 plan: filters and stores, then release

Drafted 2026-12-20 for review, before any P5 code. It plans the last phase before the Android release, with **stores and filters fully built for launch** (decided 2026-12-20). The plan is in three stages:

1. Filters and stores.
2. Release readiness.
3. The release itself.

## 0. What this changes, and what it rests on

- **Scope.** `architecture.md` section 2 defers feed filters and the store directory. This plan brings both into the first release, as ADR 0007 (proposed 2026-12-07) already suggested with its "P5b filters and stores". The architecture's sections 2, 17 and 18 are amended in slice 1.
- **Core is ready.** Core built every backend part these screens need on 2026-12-10, in PR #105 (B11, B24, B25 in Core's numbering). The architecture's register still calls B11 "not built", which is out of date.
- **How this was checked.** I read `shazlo-server/schema.graphql` on `main` at `5da5833`, Core's PR #105 notes, ADR 0007, ADR 0011, and the canvas screens Stores, Filters and FilterApplied. **Nothing in Core was run for this plan.** Slice 1 starts by running each filter against local Core.

## 1. The designs against Core

**Filters** (design "Filters": seven tabs down the side, each with a count badge; Clear all, Close, Show results):

| Tab | Design | Core (`FeedInput`) | Choices from |
| --- | --- | --- | --- |
| Price | a two-dot slider and Min / Max boxes, ₹0 to ₹5,000+ | `minPricePaise`, `maxPricePaise` | `feedFilterOptions.priceRange` |
| Discount | pick one: 10% to 50% off or more | `minDiscountPercent` (1 to 99) | fixed in the app, as the design |
| Stores | search; grouped LOCAL STORES (with city) and BIG LABELS | `vendorIds` for local stores, `brands` for labels (either matches, at most 20 brands) | `stores(gender)`, which has both kinds; `feedFilterOptions.stores` has local stores only |
| Product | pick any | `categories` (slugs) | `feedFilterOptions.categories` (name, count) |
| Color | pick any, with swatches | `colors`: Core's 8 families, the design's 8 | `feedFilterOptions.colors` |
| Material | pick any | `fabric` | `feedFilterOptions.materials` (name, count) |
| Location | pick any | `cities` (at most 20) | `feedFilterOptions.cities` |

The WOMAN / MAN switch already exists and sends `gender`. `feedFilterOptions` and `stores` both take `gender`, so the choices follow the collection.

**Discover with filters** (design "FilterApplied"):

- The filter button shows how many filters are on.
- Each filter that is on becomes a dark chip with ✕ ("Under ₹3k", "Blue"). The others stay plain (Stores, Product, Location).
- Each chip opens Filters on its own tab.
- The row is 44 high; P2 left its space free.

**Stores** (design "Stores"): "Stores", a search box, "Swipe one store at a time", then one card per store:

- the store's two newest photos;
- its logo, or initials in a circle;
- its name in capitals;
- the collections it sells in ("Women · Men").

`stores(gender, search)` returns all of these. Search runs on Core, up to 80 characters.

**Facts to confirm on local Core in slice 1:**

- `feedFilterOptions` narrows only by gender. Its choices do not shrink as other filters are picked, so a combination can match nothing. The app needs a "nothing matches" state.
- How `feed` treats pieces already seen under filters, and whether `feedRestart` respects filters.
- A colour outside Core's 8 families, such as maroon, matches none. This is product's call, noted in Core's PR.

**What slice 1 found (2026-12-20, Core's own selectors run read-only on the local database):**

- Every choice Core offered matched exactly the pieces it counted, and combinations narrow as expected (kurtas and black: 4).
- Choices within one filter mean "any of these"; different filters must all match. Price matches a piece whose range of sizes overlaps the range asked. Core refuses a price below zero, a lowest price above the highest, a discount outside 1% to 99%, and more than 20 cities or 20 labels; the app's filters never hold those.
- Pieces already swiped stay out under any filters. `feedRestart` takes no filters: it lets every swiped piece come back.
- `feedFilterOptions` and `stores` count against the same rate limit as `feed`.
- Core says nothing about which discounts lead somewhere: locally, 30%, 40% and 50% off match nothing.
- **The local database has no local store** (no vendor with a published brand profile): the Stores filter has no local stores, Location has no cities, and the Stores screen shows one label, "Demo Label". The Stage 1 gate needs seed data with local stores in two cities.
- The local catalog is small: 50 pieces for WOMAN, 20 for MAN.

## 2. Stage 1: filters and stores

Each slice ends as before: tests that fail first, deliberate breaks, the full suite twice, then your review and commit.

| Slice | What it builds | Notes |
| --- | --- | --- |
| 1. Filters reach the feed | A pure filter state and the `FeedInput` it makes; filters kept per collection and cleared when a person leaves; the deck restarts when they change, as it does for WOMAN / MAN | Runs every filter against local Core first. Amends the architecture's sections 2, 7, 17 and 18, and ADR 0007's status. (Built 2026-12-20: reading the choices from `feedFilterOptions` and `stores` moved to slice 2, and the chip labels to slice 3, where they are first used) |
| 2. Filters screen | All seven tabs as designed: the price slider, built with the gesture and animation libraries the app already has (no new native code); Discount as radios; Stores with search and the two groups; colour swatches; count badges; Clear all; Close; Show results || (Built 2026-12-20: also Discover's filter button with its count, so the screen can be reached and checked on the phone; the chips beside it stay in slice 3. The price slider moves the dot nearer the finger, so a tap on the track works too) |
| 3. Discover's filter row | The filter button with its count, a chip per filter that is on (with ✕) and the plain chips; each opens its tab. "Nothing matches these filters", with Clear filters. "Change filters" on the Seen all screen | (Built 2026-12-20, decided with you: Core sends the same empty slate whether nothing matches the filters or every piece that does was swiped, so with filters on one screen says both, "Nothing new matches these filters", with Clear filters, Change filters and Start swiping again. A chip's ✕ clears its filter at once; the rest of the chip opens its tab. The chips scroll sideways when they do not fit) |
| 4. Stores tab | The design's list and search for the current collection; empty, offline and failed states. Tapping a store opens Discover showing that store only (decision D2) | Replaces the "P5b" placeholder. (Built 2026-12-20: the design has no WOMAN / MAN switch on Stores and names each store's collections, so the tab lists both collections, not the current one. A store in both opens in the collection Discover shows; a store in one switches Discover to it, so the collection now lives outside the Discover screen, kept while the app runs and WOMAN at each launch. Search asks Core 300 ms after typing stops) |
| 5. Size guide and reviews (decision D4) | The card's "Size guide" (design "SizeGuide", Core's `Product.sizeChart`); the Reviews section on the back of the card, with photos (designs "Product", "ReviewPhoto"; Core's `rating`, `productReviews`) | Core has both; the app left them out because Core lacked them at the time |

**Stage 1 gate, on the phone:**

- Each filter on its own, and three together, matches what Core holds for them (counted in the database).
- Clear all.
- Switching WOMAN / MAN with filters on.
- A store from the Stores tab shows only its pieces.
- Nothing matches.
- Offline.
- Filters kept or reset as decision D1 says.

## 3. Stage 2: release readiness

| Slice | What it builds | Why |
| --- | --- | --- |
| 0. Expo packages and network status | Update the 11 packages Expo doctor flags; add the network-status library so a lost connection is retried the moment it comes back | **First of all**: it needs your new development build, and every later phone check should run on the final native build. CI goes green and builds the production bundle again |
| 6. Delete account | The design's screen, Core's `accountDelete`, then a fresh guest; fix the Privacy text that says deletion is by email | **Blocks release** (Google Play) |
| 7. Persisted queries (B8, app side) | Codegen writes the app's list of operations; the app sends ids, not query text; the release step copies the list into Core (ADR 0011) | **Blocks release**: production Core refuses query text, so today's app could not talk to it. Core's half is built |
| 8. Forced update | A blocking "Update Shazlo" screen when the app is older than Core's `minAppVersion` | Needed once old versions are in the wild |
| 9. Offline, empty and error pass | Every screen in airplane mode, with an empty account, and with Core refusing | |
| 10. Accessibility pass | Labels, touch targets, contrast, focus order; TalkBack on the phone (you) | |
| 11. Maestro suite | The flows each phase named and skipped: sign-up, cart, address, checkout, cancel, closet save, share and join, filters, stores. Run on staging | The P5 gate requires it |
| 12. Leftovers | The Liked grid's tile icons; the "swipe up" hint; the onboarding line about sizes; Terms and Privacy screens (decision D5) | |
| 13. Security review and dependency audit | The app side of section 14's checklist, item by item; `npm audit` and every dependency's licence and upkeep; findings fixed or recorded | Part of the P5 gate |
| 14. Release papers | I draft the runbooks (release, rollback, incident), the store listing text and a data-safety draft; you check and submit | |

**Stage 2 gate:**

- The full Maestro suite passes on staging.
- 30 minutes of exploratory testing on two phones (you).
- Section 16's performance budgets measured on the reference phone (you, with my scripts).

## 4. Stage 3: release (others)

**The Core session:**

| Item | What it is | When |
| --- | --- | --- |
| Staging Core | Production-like settings, the dev Firebase project | before the Maestro runs |
| B7a, then B7b | App Check: Core checks that requests come from the real app. B7a only watches and logs; B7b refuses others. | B7a before closed testing; **B7b before going past 10%** |
| B22 | Rate limits: `feed` per IP, checkout per account | before release |
| Each release | Copy the app's operation list into Core and deploy it first | every build or update |
| From P4b | Closet rename and delete, covers, refusing duplicate names, removing members and changing roles | when ready |
| From P5 slice 3 | Why a feed is empty: a field on `feed` saying "nothing matches these filters" or "seen everything that matches", so Discover can show the right one | when ready; the app's single screen works until then |

**The website:** `assetlinks.json`, so closet and product links open the app; a real product page at `/p/…`.

**You:**

- Play Console: the listing, the data-safety form, the signing key.
- Decision U13: which server `api.shazlo.store` points to.
- The rollout: internal testers, then closed testing, then 10%, 50%, 100%. Each step waits for at least 99.5% crash-free sessions and 48 hours with no new serious issue.

## 5. Decisions

All seven were decided as recommended on 2026-12-20.

- **D1. Do filters survive closing the app?** Decided: yes, kept on the phone until cleared, separately for WOMAN and MAN; cleared on sign-out.
- **D2. What does opening a store do?** Decided: Discover with that store alone. Other filters are cleared, and the Stores chip names the store. This is ADR 0007's open decision 5.
- **D3. What happens to filters on switching WOMAN / MAN?** Decided: each collection keeps its own (this follows from D1).
- **D4. Size guide and reviews in this phase?** Decided: yes. They are designed, Core has both, and they are small.
- **D5. Terms and Privacy.** The canvas has both screens; the app has neither. Decided: in-app screens that open the website's pages, so there is a single source (ADR 0007's open decision 7).
- **D6. Returns.** The design "ReturnRequest" exists and Core supports it; the architecture defers it. Decided: keep it deferred.
- **D7. The coins counter.** Decided: keep it left out; Core has no coins.

## 6. Order and size

Rough order: slice 0 (needs your build), then Stage 1 (slices 1 to 5), then slices 6 and 7, the two release blockers, then 8 to 14.

The two largest pieces are the Filters screen (slice 2) and persisted queries (slice 7), because of their release steps. Everything else is about the size of a P4b slice.

Nothing in Stage 1 waits on Core. Stage 2's Maestro runs wait on staging Core.
