# P4: Checkout and orders: report

Written 2026-12-17 for the review of the P4 pull request (`app/p4`). Everything is in `app-expo/`. The plan is phase P4 in `architecture.md` section 17; the checkout rules are section 11.2; the design is the "Shazlo App Screens" canvas.

## 1. What was built

| Slice | Commit | What it holds |
| --- | --- | --- |
| 1 Checkout engine | `2eb5794` | B21 checkout for one identity: the pointer (`start_key`, `attempt_id`, `phase`, `updated_at` only) written before each request; reconciliation with Core by the table of section 11.2; the fence before any new key; `idempotency_conflict` and `attempt_closed`; a truthful Stop. A pretend B21 Core (`src/test/b21Simulator.ts`) behind a fake `fetch` under the real Apollo client, instead of MSW |
| 2 Review your order | `cf0d298` | The engine per identity on its own database, reconciled on start and on coming back to the app. Review your order (design "Checkout") with Core's quote, Cash or UPI on delivery, Change to a Delivery address picker. Two engine bugs these tests found: requests dropped while another ran, and a loop when changing the way to pay |
| 3 Order placed | `73314f1` | Order placed (design "OrderPlaced"), one card per shop; Finishing your order with Stop this order when Place order gets no answer, after a restart too; Not placed with Core's reason |
| Fix | `f037ba5` | Found on the phone: a refused quote was never asked for again, even after the address was fixed. Now asked again each time the review comes into view; Edit this address and Choose another address |
| 4 Your orders | `420acb6` | Your orders (design "Orders"): status pills, pieces and totals, paging, refreshed on each visit |
| 5 Order details | `1d1faf5` | Order details (design "OrderDetail"): timeline, pieces, how it is paid; Cancel order while placed or confirmed, asking first, never resent |

## 2. How it was checked

- **Automated:** codegen without drift, typecheck as CI, ESLint (with the layer rules), Prettier, and Jest: 674 tests. The checkout cases T1, T2 and T4–T7 (defined in section 11.2) run the real engine, the real Apollo links and the pointer on real SQLite against the pretend Core, which loses answers, cuts off requests, edits the bag and expires attempts on command.
- **Deliberate breaks:** each slice broke its new rules on purpose (slice 1: 15, slice 2: 13, slice 3: 11, the fix: 3, slice 4: 8, slice 5: 9) and confirmed a test failed. Where one was not caught, the test was strengthened and the break run again.
- **One unexplained failure:** in slice 4, one full run had one failing test, not seen in the 6 full runs after it. Its name was not recorded; full runs are now saved by test name.
- **On the phone, against Core with B21 on the laptop:**

| Gate check | Result | Core |
| --- | --- | --- |
| Order with no address saved, then one added | Passed | |
| A refused address edited to a served pincode | Passed after the fix (`f037ba5`) | |
| Change the way to pay and the address | Passed | each change cancelled the previous attempt first |
| Place an order | Passed | one order |
| **Lost answer to Place order gives exactly one order** | Passed, unplanned: Core lacked a migration (section 3) and every confirm failed; once applied, the app's own resend placed it | exactly one order, `SHZ-2026-000031` |
| **Stop during an unknown outcome** | Passed: airplane mode, Stop, "stopped" only once Core answered | attempt cancelled, no order |
| A bag from two shops | Passed | one order per shop |
| **Bag changed elsewhere before Place order** | Passed (the bag changed in the database while on the review) | attempt `rejected`, `cart_changed`; no order |
| **Expiry** | Passed (the attempt's expiry moved into the past) | attempt `expired`; no order |
| Your orders, Order details, Cancel order | Passed | exactly the one order cancelled |
| TalkBack | Not checked | |

## 3. Found on the way

1. **Core's local database was four migrations behind `main`** (`orders.0013_outbox_delivery`, `catalog.0014_product_rating`, `reviews.0001`, `reviews.0002`), so every confirm failed inside Core and rolled back. Not an app bug; it was applied by hand. The app behaved as designed: "Finishing your order…", resent with backoff, one order once Core could place it.
2. **A refused quote stuck on screen** (fixed in `f037ba5`, with tests that failed first).
3. **Two engine bugs caught by the slice 2 tests:** a request asked for while another ran was dropped (now run in order), and the engine's own fence before a new quote showed as "ended" and looped (now quiet).

## 4. Decisions to confirm

Made with you:
- The review leaves out MRP and discount rows: Core's quote has no MRP.
- Change opens a pick-an-address screen (no design).
- Payment offers what Core lists, never Online (P7).
- The test simulator is a pretend Core behind a fake `fetch`, not MSW.

Made by me:
- The stored phase is never `reconciling`; the last request is kept, as the reconciliation table needs it (recorded in section 11.2).
- When Core ends a review at Place order (bag changed, price changed, expired), the review explains it and quotes afresh, rather than a separate screen.
- An unknown Place order opens Finishing your order; a placed one opens Order placed.
- Order details adds Cancel order (the gate) and leaves out the address, return lines and Return items (not in Core's order; returns are P6).
- Cancel order is never resent by the link; the order is read again after a failure.
- The order number uses the phone's monospace font (JetBrains Mono is not bundled).

## 5. What is NOT verified

- **Maestro flows** named in the gate (`checkout-cod`, `checkout-out-of-stock`, `checkout-cart-changed-elsewhere`, `token-expiry-during-confirm`, `order-cancel`): not written; the same paths were checked by hand above.
- **T3, the ID token expiring during the confirm**, on a device.
- **A proxy that delays or drops responses:** not used. The lost answer and the unknown outcome were met for real (the migration, airplane mode), and the bag change and expiry were made in the database.
- **TalkBack**, and **deployed Core**.
- **Network regained** as a reconcile trigger: no network-status library yet (needs the next native build); backoff retries cover it.

## 6. Known gaps

- Finishing your order could say "not placed yet" after a few failed tries, since Core says the attempt is still open; today it shows the spinner and Stop.
- Core's order carries no delivery address, so Order details cannot show where it goes.
- No surface outside checkout for an order left unknown after a restart: it shows when the person opens checkout.
- Still open from P3: the shared link opens a blank website page; the Liked card's "swipe up" hint; the onboarding line about sizes in My Bag; Expo doctor in CI.
