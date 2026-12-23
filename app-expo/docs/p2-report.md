# P2: Swipe engine, feed, product details, Liked: report

Written 2026-12-16 for the review of the P2 pull request (`app/p2`). Everything is in `app-expo/`. The plan is phase P2 in `architecture.md` section 17; the design is the "Shazlo App Screens" canvas.

## 1. What was built

| Slice | Commit | What it holds |
| --- | --- | --- |
| 1 Swipe queue | `5b8de1c` | Swipes stored per user in SQLite (`swipe_events`), sent in batches of up to 50 with Core's result per swipe (B3); retries with backoff; capacity limits; purge of answered rows |
| 2 Queue host and deck | `21c7406` | One queue open per identity, closed and reopened on account changes; swipes sent before signing out; the deck controller (slates, refill, WOMAN / MAN, offline) |
| 3 Card and gestures | `27506da` | Discover to the design: the card, swipe right, left and up, size chips, add to bag (held until Core answers), seen all with Start swiping again, offline banner, waiting card |
| 4 Card details | `5d064a5` | The ⓘ button turns the card over: description, material, returns, from Core's `product` |
| 5a Liked | `1e614ac` | Liked Stuff from Core's `likedProducts` (B2): grid, paging, remove with `likeRemove`, empty state |
| 5b Liked card | `e7ffb9e` | A liked piece on its own card with Add to bag; the card front, back and display rules moved to `ui/patterns` so every screen shares them; add-to-bag messages in the cart feature |
| 5c Saving row | `f191ae4` | "Saving N likes…" for likes still in the queue; Liked refreshes when they are sent; "One item is no longer available" for a like Core did not keep |
| Device fixes 1 | `d730a62` | Size picks: an unpicked size is never added; picks forgotten on Start swiping again; picks belong to the account that made them |
| Device fixes 2 | the two commits after `d730a62` | Pieces swiped offline no longer come back after reopening; the send-on-background trigger as a tested function with a log line; Tier A recorded |

## 2. How it was checked

- **Automated:** typecheck as CI, ESLint (with the layer rules), Prettier, and Jest: 45 suites, 501 tests. The swipe queue is tested on real SQLite with the real migrations.
- **Deliberate breaks:** every slice and fix broke each new rule on purpose and confirmed a test failed. Where a break was not caught, a test was added or strengthened, and the commit messages say which.
- **On the phone** (development build against Core on the laptop, through the phone's hotspot):

| Check | Result |
| --- | --- |
| P0 spike 4, SQLCipher | Passed, all rows. Storage is **Tier A** (section 7 updated); Tier B and U16 are not needed |
| Kill with swipes waiting | Passed: 10 swipes made offline, app force-stopped, reopened online; Core gained exactly those 10, once each. Found the repeated-cards bug (section 3) |
| Offline, then online | Passed: offline banner, swiping went on, Liked showed "Saving…", the likes appeared once back online |
| Send on going to the background | Passed with a caveat: the log shows the send starts when Home is pressed and every swipe reached Core. Not shown: that it beats a network cut 1 to 2 seconds later (section 5) |
| Smoothness | Passed by eye: fast swiping and slow drags did not stutter. Not measured (section 5) |
| TalkBack | Skipped by decision; not verified |

## 3. Bugs found on the phone, and fixed

1. **Add to bag felt slow.** The card waited for Core before flying up. Now it leaves at once and the bag swipe is recorded only when Core has added it; a refusal brings the card back (slice 3).
2. **An unpicked size was still added.** Products with one variant (21 of 60 demo products) were added without a pick, though the variant shows as a size chip. A chip must now be picked, even the only one (`d730a62`). Found next to it and fixed: old picks after Start swiping again, and picks shown to the next person signed in.
3. **Pieces just swiped came back after reopening.** The app sent the queued swipes and asked for cards at the same moment; Core could pick the cards first. The deck now also hides pieces whose swipe Core answered after the cards were asked for. The gap came from slice 3, when the slate filter stopped hiding answered swipes.

## 4. Decisions I made that you should confirm

- **Left out of the designs:** Reviews and the rating line (Core had none when P2 was built), Share, Size guide, the filter row (after P2), Add to closet (closets later).
- **Added to the designs:** "Buy on the label's site" on a liked piece sold elsewhere; the "Saving N likes…" row (the design has no state for it; it is a count, because queue rows hold no product details).
- **Returns text** is built only from Core's `returnable` and `returnWindowDays`; the design's extra promises (unused items, refund days) are not shown.
- **"N items" on Liked** shows "50+ items" while Core may have more pages, because Core gives no total.
- **Seen all** uses the Welcome screen's photos.
- **The only size must still be picked** (section 3, bug 2).

## 5. What is NOT verified

- **TalkBack:** the Like, Pass and Add to bag actions and the spoken names are tested in code, not on a device.
- **Performance budgets** in section 16: 60 fps by Perfetto, renders during a drag, SQLite commit time, prefetch. Only the eye test was done.
- **Maestro flows** named in the P2 gate (`kill-with-pending-swipes`, `offline-then-online`, `background-flush`) are not written; the same checks were run by hand (section 2).
- **Against deployed Core:** all checks ran against Core on the laptop, not a deployed Core with B2 and B3.
- **Send on background under a network cut:** each request first waits up to 3 seconds for an App Check token (`APP_CHECK_TIMEOUT_MS`), and Firebase was throttling this phone ("Too many attempts"). A send started on Home may still be waiting when the network goes.

## 6. Known gaps (not built)

- Ratings and reviews: Core added them on `main` after P2 was built (B23: `Product.rating`, `productReviews`, review submission). Showing them on the card and its back is follow-up work.
- Filters (planned after P2).
- A network-status library (needs the next native build); the retry timer covers a lost connection for now.
- Resuming a guest's add to bag after they sign up.
- Variants that differ only by colour: two identical size chips, or none; needs a colour picker in the design.
- Why App Check is throttled on the development phone, and whether its wait slows every request.
- Still open from P1: the P0 report and ADR 0007; the Instagram link; `CONSENT_VERSIONS` and gender and birth year at sign-up.
