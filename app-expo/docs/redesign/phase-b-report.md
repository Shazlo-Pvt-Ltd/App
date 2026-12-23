# Redesign Phase B: report

Written 2026-12-22. Branch `app/redesign`, everything in `app-expo/`. The plan is [phase-b-plan.json](phase-b-plan.json). Its sixteen open questions (D1–D16) took their stated defaults, listed in [README.md](README.md) under Phase B. Nothing in Core was changed. The app uses only what Core already has, with the fallbacks in [core-asks.md](core-asks.md).

Nothing is committed: the commit is yours.

## 1. What was built

| Screen | What it holds |
| --- | --- |
| S-15 Mystery coins | The coins pill opens a sheet: the coin, a COMING SOON chip, two tiles and Got it. It sits behind the `mysteryCoins` flag and shows 0 coins |
| S-16 Filters | Show (Women, Men, All), Price (a slider plus Min and Max fields), Category, Fabric, Colour and Brand. Reset, Show results and Close. Options for each Show come from Core. Brand is hidden in a store's deck. At most 20 picks per list |
| Filter pills (S-10, S-11, S-39) | A pill per filter, with no Size pill. A pill with a filter set takes the selected look. "Change filters" sits under Start swiping again (S-18) |
| S-36 / S-37 Return items | A Return items button on delivered orders. Pick pieces, pick one of four reasons, sent once. Refusals are shown on the right pieces |
| S-38 Stores | Search (up to 80 characters), store cards, and loading, empty, no-match, failed and offline states |
| S-39 A store's deck | The store's name as the title, with the Discover tab shown active. WOMEN or MEN go to Discover. Android Back returns to Stores. Each store gets a fresh deck |
| S-41 Give your feedback | Stars, an optional topic and a message, sent through the mail app (Core has no feedback endpoint) |
| S-43 Delete account | A dialog that re-authenticates the person first: Google's picker for Google accounts, a password step for email accounts. It shows a line for every failure, then goes to Welcome with a fresh guest. A deleted identity at launch also becomes a fresh guest |
| Closet options | A sheet with Rename (owner and editors), Delete (owner only, asking first), Leave and Cancel |

The kit gained SegmentedControl, RangeSlider, StarRating, Dialog and a returns icon.

New routes:
- `/filters`
- `/feedback`
- `/orders/[id]/return`
- `(tabs)/store` (a hidden tab)
- `/settings/delete-account` (a dialog)

## 2. How it was checked

- **Automated:** codegen with no drift, typecheck, lint with the layer rules, Prettier, and Jest. **1,747 of 1,747 tests in 118 files pass**, run twice in a row (Phase A ended at 1,237).
- **Adversarial review:**
  - Eight reviewers covered delete account, deck and filters, stores, returns, feedback, closets, the kit, and cross-cutting code.
  - 20 findings: 1 major and 19 minor. None was refuted.
  - All were fixed, each with a test, and a second agent confirmed every fix.
- **Not run:** anything on a phone (section 5).

## 3. Found and fixed in the review

1. **A deleted account could get stuck on the error screen** (major). Sign-out waited for Google sign-out before Firebase sign-out. On a phone where Google's sign-out fails, Firebase kept the deleted identity, and every launch was refused. Now a Google failure is logged, and Firebase sign-out always runs.
2. **A deletion confirmed late left the dialog open.** If the deletion's answer was lost and Core later said the token was revoked, the person became a guest under a dialog that still said "could not confirm". The next Delete then said it failed. It now goes to Welcome.
3. **Filters and decks:**
   - A typed price is now applied without leaving the field.
   - A hidden deck no longer reloads when filters change and change back.
   - WOMEN/MEN now drops the picks the new collection doesn't offer.
   - Restarting in a store deck also restarts Discover.
   - A hidden store deck no longer fetches for nothing.
   - The coins pill now has a real 48 dp touch target.
4. **Returns:** a resend after a lost answer counts as done. It used to say "can no longer be returned".
5. **Feedback and Profile:**
   - Profile rows are locked while signing out.
   - "No mail app found" now scrolls into view.
6. **Closets:**
   - Delete shows that it's in progress and blocks other taps.
   - Rename now accepts a change in capitals or spacing.
7. **Kit:**
   - The slider takes the thumb under the finger.
   - Stars and segments have real 48 dp targets.
   - The Dialog scrolls when the keyboard leaves too little room.
8. **Other fixes:**
   - Screen readers now hear Discover as the selected tab in a store's deck.
   - Two tests passed whatever the code did. They now check something.
   - Section 10 of `architecture.md` was corrected: Core revokes the token after the commit, not in the same transaction.
9. **Flaky tests under load:**
   - Loading-state tests now hold Core's answer with a new helper, `src/test/heldAnswers.ts`, instead of relying on mock delays.
   - `jest.config.js` now runs on half the CPU threads, with a 20 s test timeout.

## 4. Decisions to confirm

- **D1 to D16:** they are in the README under Phase B. The ones to look at:
  - D10: returns list every piece, and the reason is sent as an English label.
  - D12: how re-authentication works.
  - D13: the deletion copy, which legal should check.
  - D16: Google sign-in to an account deleted less than 10 minutes ago quietly becomes a fresh guest.
- **Feedback in Profile:** it now always opens S-41, and the old direct mail link is removed.

## 5. What is NOT verified

Anything on a phone. In particular:

- **Deleting an account:**
  - An email account and a Google account, including the wrong Google account.
  - Within and past 5 minutes of signing in again.
  - Killing the app right after Delete.
  - Signing in again within 10 minutes.
- **Controls:**
  - Dragging the price slider, including inside the scrolling Filters page.
  - TalkBack on the slider thumbs.
  - The 48 dp targets inside scrolling rows.
- **The mail app** on Android 11 and later, with and without a mail app installed.
- **The keyboard** on Feedback, Rename and the password step.
- **TalkBack** behind the delete dialog.

## 6. Known gaps and release blockers

- **Google Play:**
  - Play also needs a web link where people can ask for deletion without the app.
  - The data-safety form must say that deletion is available in the app.
  - The privacy policy should say that orders are kept with the name, phone and address blanked.
- **Core gaps, each with its fallback** (from core-asks.md):
  - Per-piece returnability and a reason enum.
  - `feedbackSubmit`.
  - Size and brand filters.
  - Coins.
  - New ask P2 #14: account deletion should leave shared closets. Today a deleted owner's shared closet keeps its links, and nobody can delete it.
  - New ask P3 #15: a per-store feed restart.
  - New ask P3 #16: an id on StoreCard.
- **Known behaviour:**
  - A new MEN customer can briefly see WOMEN after the sign-in modal closes. Discover doesn't ask for gender while it is out of focus.
  - In a store's deck, Discover is drawn active.
- **Phase C (dark mode)** is planned in [phase-c-plan.json](phase-c-plan.json). It needs a new development build.
