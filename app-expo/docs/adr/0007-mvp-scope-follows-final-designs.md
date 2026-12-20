# 0007: The MVP scope follows the final designs

- Status: proposed (draft of 2026-12-07, for the owner to accept or change). Accepted in part:
  closets and invites on 2026-12-16 (built in P4b); feed filters, the store directory, size guides
  and reviews on 2026-12-20 (built in P5, `../p5-plan.md`). Returns stay deferred (P5 decision D6)
- Amends: `../architecture.md` sections 2 (MVP scope), 17 (phases) and 18 (backend register)
- See: the design canvas "Shazlo App Screens" (54 screens, version `1796644573-85f4`,
  https://claude.ai/artifact/NqeLizTE8Nr9PWWwYWH78p)

## Context

Architecture revision 3.4 (frozen 2026-11-15) scoped the first release to the core buy loop. Its
section 2 defers closets and the SAVE swipe, invites, sharing and deep links, feed filters, shops,
the returns screens, rewards and profile fields.

The final designs arrived afterwards. They have 54 screens in six groups: get started and guest (8),
discover and swipe (12), filters (8), liked and bag (8), closets and sharing (7), and profile,
orders and account (11). They show most of what section 2 deferred: seven filter tabs, a store
directory, closets with roles and invite links, a return form, product sharing and size guides. They
ask for gender and age at sign-up, and they show a "Coins" teaser marked "coming soon".

How this was read:

- All 54 screens were read from the canvas. Every screen is a static mock, so behaviour is inferred
  from the markup and copy. Several controls are stubs (for example "Make default", "Delete
  address", "More options" on a closet and "Get help with this order").
- Core was checked by reading `shazlo-server/schema.graphql` on branch `app/p0` on 2026-12-07. Only
  the schema was read; no resolver and no running behaviour was checked.

What Core already has, against what the designs need:

| The designs need                                    | In Core today                                                                                      | Result                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------- |
| Filters: price, product type, material, store       | `feed` takes `minPricePaise`, `maxPricePaise`, `categories`, `fabric`, `vendorIds`                 | no change                       |
| Filters: minimum discount, colour, city             | not in `FeedInput`; `Variant` has `color`, `mrpPaise` and `pricePaise`; `Vendor` has only a name   | B23                             |
| Store directory with search, local and big labels   | `Vendor` has `id` and `name`; there is no query that lists vendors                                 | B11                             |
| A sold-out flag on each size                        | `Variant` has no availability field                                                                | B4                              |
| Rating, review count and customer review photos     | not on `Product`                                                                                  | B24                             |
| Size chart for a product                            | not on `Product`                                                                                   | B25                             |
| Closets: create, save, bulk add to bag, invite, join, leave | present: `closetCreate`, `closetAddItem`, `closetRemoveItem`, `closetInvite`, `closetInviteRevoke`, `closetJoin`, `closetLeave`, `closetAddToCart` | no change         |
| Closet roles Owner, Editor and Viewer; "Added by"   | `ClosetRole` has OWNER and EDITOR; `closetInvite` takes no role; `Closet.items` carry no adder     | B26                             |
| Share links and deep links                          | `closetInvite` returns a token string; no public product link; the website needs `assetlinks.json` | B27                             |
| Gender and age collected at sign-up                 | `completeSignUp` takes terms version, privacy version and first name only                          | B28                             |
| "Seen everything" with a restart                    | no seen-reset operation in the schema; whether `feed` already skips seen products was not checked  | B29 (to be verified)            |
| Down swipe saves to a closet                        | `SwipeAction` already has `SAVE`                                                                   | no change                       |
| Return items; cancel an order                       | present: `returnRequest(orderId, itemIds, reason)`, `orderCancel`; statuses include `RETURN_REQUESTED` and `RETURNED` | no change         |
| One delivery per store; Free delivery               | `Order` has one `vendor` and `deliveryFeePaise`; how `orderPlace` splits a multi-store cart was not checked | to be verified           |
| Coins balance and rewards                           | nothing in Core; the screen says "coming soon" and shows 0                                         | not built (see Decision 3)      |

## Decision

1. **The final 54 screens are the MVP.** The items that section 2 defers and the designs show move
   into the MVP: the SAVE swipe and closets (with roles, invites and "add to bag"), feed filters, the
   store directory, product sharing and invite links with app links, the returns screens, size
   guides and customer review photos.
2. **Backend:** B4 (variant availability) and B11 (vendors) move from post-MVP to MVP blockers, and
   these are added as proposed, each needed before the phase that builds its screens:
   - B23: feed filters for minimum discount, colour and vendor city
   - B24: rating, review count and read-only reviews with photos
   - B25: size charts
   - B26: a Viewer role, a role on the invite, and "added by" on closet items
   - B27: public product links, closet invite links and the website's `assetlinks.json`
   - B28: gender and age at sign-up
   - B29: seen-all restart (only if Core does not already have it)

   The numbers B23 to B29 are this draft's own. Section 18 is not changed until the owner confirms
   them.
3. **Still deferred:** online payments, iOS, push notifications (Core has `deviceRegister`, but B6
   and a real FCM project are missing), a coin ledger and search. The Coins screen is built as the
   designed "coming soon" teaser with no balance behind it. The coin counter in the Discover header
   is shown only if the owner decides it should be (Open decision 4).
4. **Phases.** P1 to P4 keep their plan and take the matching screens: the welcome and
   onboarding screens, guest gates, profile, help, legal and delete screens in P1; and the returns
   and order-cancel screens in P4. Two phases are added before hardening: P5a closets and sharing,
   P5b filters and stores. Hardening and release follow, with its own scope unchanged.

## Consequences

- The MVP is larger. Seven more Core changes join B21, B3, B2, B8 and B7 as dependencies, so the
  risk "Core dependencies slip and block release" is higher. Until they merge, the new screens are
  built against simulated answers, as for B21 and B3 (section 19).
- The privacy and Play data-safety statements must cover gender and age, which sign-up would now
  collect.
- The in-app Privacy text says deletion is requested by email, while Profile has an in-app delete
  screen. Play requires in-app deletion, so that text must be corrected. Terms and Privacy exist as
  in-app screens and as pages on the website; one must be the single source.
- Nothing here is built or verified beyond the schema reading above. In particular, the closet,
  return and order rules in Core were not run.
- Sign-up with Firebase linking (a guest becoming an account on the same uid) is untested by the
  P0 spikes and stays a P1 device check.

## Rejected

- **Keeping section 2 as frozen and building only its scope.** The shipped app would not match the
  designs, and the deferred items would return as a second scope change after launch.
- **Building every designed screen at once.** It breaks the phase gates; each screen group is
  placed in a phase that has a device sign-off.
- **A Viewer role or "added by" kept only in the app.** Core enforces roles, and a client-only role
  would not stop an editor's request being accepted.
- **Re-numbering the whole phase plan.** Adding P5a and P5b keeps the existing phase names that
  tests, reports and the risk register already use.

## Open decisions for the owner

1. Confirm or change the B23 to B29 list and its numbers. The brief named B23 to B30; one item is
   not yet accounted for in this draft.
2. Confirm the phase placement in Decision 4.
3. Gender and age at sign-up: keep both, and what is age used for (the screen gives no reason)?
4. Coins: show the Discover header counter, or only the teaser?
5. The Stores screen says "Swipe one store at a time": confirm that opening a store filters the feed
   to that vendor.
6. Checkout says prices and delivery are held for 30 minutes. Confirm it matches the B21 attempt
   lifetime (decision U15).
7. Which is the single source for Terms and Privacy: the website or the app?
