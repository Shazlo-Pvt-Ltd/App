# P4b: Closets and sharing: report

Written 2026-12-17 for the review of the P4b pull request (`app/p4b`). Everything is in `app-expo/`. The plan is phase P4b in `architecture.md` section 17; the design is the "Shazlo App Screens" canvas. Core's closets (B29, B30) were used as they are: nothing in Core was changed.

## 1. What was built

| Slice | What it holds |
| --- | --- |
| 1 My Closets | My Closets (design "Closets"): two columns of cards, each a cover of four photos from its pieces, the name, "N items · Shared" with members' initials or "Only you" with a lock; New closet (design "NewCloset") with suggestions, at most 50 closets; empty, failed and offline states. Guests keep the existing "Closets live in your account" gate (design "GuestClosets") |
| 2 A closet | The closet (design "ClosetDetail"): who is in it, "+ Invite" for owners and editors, pieces with "Added by", remove at once and put back if Core refuses, select pieces and Add N to bag, asking sizes first in a Pick sizes sheet; a piece on its own card (design "ClosetCard"); More options: Leave closet, asking first ("Leave and delete" when the last one in) |
| 3 Save to closet | Save to closet sheet (design "SaveToCloset"): only closets the person may add to, those already holding the piece ticked and fixed, New closet inside it. Reached by the down-swipe on Discover (the card flies off; closed unsaved, it comes back; recorded as SAVE only once Core saved it), Add to closet on the Liked card, Move to closet in the bag and on a bag piece's card (out of the bag only once saved) |
| 4 Share closet | Share closet (design "ClosetShare"): Edit or View for people who join, Share invite link (a new link from Core through the phone's share menu), the people with Owner / Editor / Viewer pills, Turn off invite links for the owner, asking first; a viewer sees the people only |
| 5 Join and links | A closet invite opened from its link (design "ClosetJoin"): who invited, the closet, items and people, Join closet and Not now; a guest joins Shazlo first and comes back to it; links that expired or were turned off, full closets and the 50-closet limit each say so. Android App Links for `https://www.shazlo.store/c/…` and `/p/…`; a product link opens the product. Invite tokens are blanked in logs and Sentry breadcrumbs |

Nothing of P4b is committed yet: the commit is yours.

## 2. How it was checked

- **Automated:** codegen without drift, typecheck (as CI, and with Expo's typed routes), ESLint with the layer rules, Prettier, and Jest as CI runs it (`--ci --coverage`), twice: 750 of 750 tests in 73 files passed both times, with no console warnings or errors. Coverage: 90.1% of statements, 86.3% of branches.
- **Deliberate breaks:** each slice broke its new rules on purpose and confirmed a test failed: slice 1: 7, slice 2: 11, slice 3: 10, slice 4: 7, slice 5: 9. One was missed at first (Move to closet on a bag piece's card taking it out of the bag though nothing was saved): the test gave Core no answer for a removal, so the removal failed anyway; it now gives one, and the break is caught.
- **Not run:** anything on a phone. The App Links need a new development build (section 6).

## 3. Found on the way

1. **People in two closets got one role everywhere.** Core's `ClosetMember.id` is the person's id, so the cache merged a person's membership across closets: an owner of one closet and a viewer of another showed one role in both, and Save to closet could offer a closet they may only view. Members are now kept inside their closet (`cache.ts`). Found by the Save to closet test, which failed first.
2. **Adding a closet to the bag warned when the bag was not on screen**, as it asked Apollo to refetch a `Bag` query no screen was watching. The bag is now dropped from the cache instead, so whichever screen shows it next asks Core.
3. **Expo's typed routes named the closet route `/closets/[id]/index`,** so a local `npm run typecheck` (with `expo start`'s generated types) failed while CI, which has no generated types, passed. The closet page moved from `closets/[id]/index.tsx` to `closets/[id].tsx`, the same shape as `orders/[id].tsx`.
4. **Two closets could share a name** (found on the phone). Core refuses only empty or too-long names. The New closet sheet, in My Closets and in Save to closet, now refuses a name already in the person's closets, capitals and extra spaces aside, before asking Core. Core should refuse it too: two phones at once, or joining someone's closet, can still give two of a name (to ask of the Core session).
5. **Core has no rename or delete for a closet, and no cover:** the user asked the Core session for `closetRename`, `closetDelete` and `Closet.previews`.

## 4. Decisions to confirm

Made with you (2026-12-17 and 2026-12-20):
- A down-swipe opens Save to closet; closed unsaved, the card comes back; SAVE is recorded only once Core saved it.
- Adding a closet to the bag asks sizes first, in a sheet.
- The Android App Links come now, with a new development build.
- A closet offers Leave only until Core has rename and delete.
- The owner's button reads "Turn off invite links", not the design's "Turn off this link", as it turns off every live link of the closet (2026-12-20).
- No request to join: a link joins at once, held in by its role, its 14 days or 20 joins, the 20-person limit and Turn off invite links (2026-12-20).

Made by me:
- **A shared product's link opens the product on the Liked card's layout, headed "Product"** (card, details, Add to closet, Add to bag). The canvas has no page for a shared product; this replaced the "built in P2" placeholder at `/product/[id]`.
- The invite leaves out the design's row of members' initials: Core's preview gives only the inviter's first name and how many are in it. The inviter's avatar shows one initial, not two.
- A viewer's invite says "Join to see the closet and shop its pieces together", not the design's "add pieces you love" (the design shows the editor's).
- A guest's Join reads "Join Shazlo to join this closet" and opens sign-up; closing sign-up comes back to the invite, where Join closet joins.
- Making an invite link is never resent after a lost answer (each call makes another link, at most 10 live); joining and turning links off are.
- Share closet's message: `Join my closet "<name>" on Shazlo: <link>`.
- Closets the person can only view are left out of Save to closet, not shown disabled.
- Move to closet in the bag says "Moved to <closet>" once saved and removed.

## 5. What is NOT verified

- **Anything on a phone**: the down-swipe feel, the sheets, two accounts sharing a closet.
- **App Links**: need the new build, and the website's `assetlinks.json` (section 6). Until then, an `https` link opens the website; `shazlo://c/<token>` opens the app now (the scheme exists).
- **Maestro flows** named in the gate (`closet-save`, `closet-share-join`): not written, as in P3 and P4.
- **TalkBack**, and **deployed Core**.

## 6. Known gaps and release blockers

- **Release blocker:** `www.shazlo.store/.well-known/assetlinks.json` must list each variant's package (`com.shazlo.mobile`, `.preview`, `.dev`) with its signing key's SHA-256, or Android opens the links in the browser.
- **Release blocker, from P3:** the website shows a blank page at `/p/…` for people without the app.
- Rename, delete and cover photos for a closet wait for Core.
- **The owner cannot remove anyone or change their role once they joined:** Core has neither. Turning the links off stops only new joins. To ask of the Core session: `closetMemberRemove` and `closetMemberSetRole`, owner only.
- The Liked grid's tile icons for closet and bag are not built.
- Still open from P3 and P4: the Liked card's "swipe up" hint; Expo doctor in CI; the Expo SDK upgrade.
