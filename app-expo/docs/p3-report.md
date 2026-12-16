# P3: Bag, addresses, two sizes and sharing: report

Written 2026-12-17 for the review of the P3 pull request (`app/p3`). Everything is in `app-expo/`. The plan is phase P3 in `architecture.md` section 17; the design is the "Shazlo App Screens" canvas.

## 1. What was built

| Slice | Commit | What it holds |
| --- | --- | --- |
| 1 My Bag | `8f104c9` | My Bag to the design: lines with photo, brand, size, price and quantity (1 to 5), Remove, sold-out lines marked and kept out of checkout, the subtotal as Core gives it, the empty state, the Bag tab badge. Changes show at once and roll back if Core refuses. Also in this commit: closets move into the MVP as phase P4b (architecture) |
| 2 Bag card | `7f54ad8` | A bag piece on its own card, opened from My Bag: the card turns over for its details, shows the size in the bag, and has Remove |
| 3 Addresses | `f15cb70` | Addresses to the design: the default first and ringed, Home / Work / Other, Edit, Delete (asks first), Make default, Add a new address, the 10-address limit |
| 4 Address form | `ee1a7ad` | New address and Edit address to the design: the same checks as Core, the pincode checked with Core as it is typed, Home / Work / Other, the default box. A new address is never resent automatically |
| 5 Two sizes | `586bcc2` | On a bag piece's card, picking another size adds it as a line of its own (decided 2026-12-17) |
| 6 Sharing | the commit after `586bcc2` | The design's Share button and share sheet on Discover, Liked and bag cards, with Core's link (decided 2026-12-17) |

## 2. How it was checked

- **Automated:** codegen without drift, typecheck as CI, ESLint (with the layer rules), Prettier, and Jest: 53 suites, 580 tests, run twice in a row with the same result.
- **Deliberate breaks:** each slice broke its new rules on purpose and confirmed a test failed (slice 3: 12, slice 4: 15, slice 5: 8, slice 6: 8). Where a break was not caught, the test was strengthened and the break run again: edit opening the wrong address (slice 3), asking Core about an incomplete pincode (slice 4), the share sheet's price ignoring the size picked (slice 6).
- **On the phone** (development build against Core on the laptop, through the phone's hotspot; Core had 81 served pincodes):

| Check | Result |
| --- | --- |
| A. My Bag: badge, quantity limits, a piece's card, Remove | Passed |
| B, D, E. Addresses: first address, a second one, edit, Make default, delete | Passed |
| C. The address form with the keyboard open | Passed |
| F. Saving a new address offline | Not run |
| G. Another size from a bag piece's card | Tried; no failure reported |
| H. Sharing from Discover, Liked and the bag | Tried; no failure reported |
| TalkBack | Not checked |

## 3. Found on the way, and fixed

1. **A flash of "no longer in your bag" after Remove** on a bag piece's card: the line left the bag before the screen went back. The card now stays until it does (slice 2).
2. **Two flaky bag tests** under a full run: one waited too briefly, one matched two prices at once. Both rewritten to wait for what they check (slice 2).
3. **Two gaps you found on the phone:** no way to order a second size of a piece added by swiping up, and no Share. Built as slices 5 and 6.
4. **Core trap noted in the form:** sending "not default" for the default address makes Core leave the person with no default at all. The form never sends it, and the box stays ticked and locked on the default and on a first address.

## 4. Decisions to confirm

Made with you:

- The bag's sizes are read-only; a second size is added from the piece's card as a line of its own, never by changing a line.
- The most of one size in the bag is 5, as designed (Core allows 20).
- The subtotal is Core's figure, sold-out lines included.
- Home / Work / Other on the address form (not in the design).
- Closets and invites in the MVP as P4b; product sharing in the MVP, built now.
- Copy link and Instagram go through Android's share sheet, so no new native module and no new development build.

Made by me:

- A new address starts with City Ahmedabad and State Gujarat, and the label Other (Core's own default).
- The bag piece's card does not say "swipe up to add to bag", since nothing is swiped there.
- A size the bag already holds says "Size S is in your bag" on the card rather than adding to its quantity; quantity is changed in My Bag.
- A new address whose answer was lost says it may have been saved, rather than that it failed.
- The share message is "<title> on Shazlo: <link>".

## 5. What is NOT verified

- **Where a shared link leads.** On 2026-12-17 the website answered `www.shazlo.store/p/...` with a blank page. Until the website shows the product there, and P4b's App Links open the app, a friend sees nothing. Both are listed under "Blocking release" in architecture section 22.
- **Saving a new address offline** (check F).
- **TalkBack:** names and roles are tested in code, not on a device.
- **Maestro flows** named in the P3 gate (`cart`, `address`) are not written; the same paths were checked by hand.
- **Against deployed Core:** every check ran against Core on the laptop.
- **The size sheet** in the P3 row of section 17 was not built: by decision, a bag line's size does not change.

## 6. Known gaps (not built)

- The Liked card still says "swipe up to add to bag", though it adds with its button.
- Size guide, and Move to closet / Add to closet (closets come in P4b).
- Ratings and reviews on the card (Core has them on `main`, B23).
- The onboarding line "It goes straight to My Bag. Pick the size there." no longer matches the flow: a size is picked on the card.
- CI's Expo doctor step fails on `main` and every branch: eight packages are behind SDK 58's versions. The upgrade needs a new development build and a SQLCipher re-check; deferred by decision.
- App Check throttling on the development phone, and whether its wait of up to 3 seconds slows requests.
- Still open from P1 and P2: the P0 report and ADR 0007; the Instagram link; `CONSENT_VERSIONS`, gender and birth year at sign-up; resuming a guest's add to bag after sign-up; colour-only variants.
