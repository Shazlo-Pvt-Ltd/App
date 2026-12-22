# Redesign Phase A: report

Written 2026-12-21. Branch `app/redesign`, everything in `app-expo/`. The plan is [README.md](README.md) (Phase A) and [phase-a-plan.json](phase-a-plan.json). The design is the Penpot file "Shazlo app — new design". The per-screen values are in [specs/](specs/). Nothing in Core was changed. What Core lacks is in [core-asks.md](core-asks.md), and the app ships each fallback named there.

Nothing is committed: the commit is yours.

## 1. What was built

| Group | What it holds |
| --- | --- |
| Foundations | Kit tokens: colours split by role (ready for dark values in Phase C), type scale, radii, washes. Button 54/r12 with sizes, `danger` and `blocked`. TextField 46/r10. Chip, Pill, Radio rows, Divider, Icon (kit glyphs), ScreenHeader, BottomSheet, SizesSheet, Avatar and initials. Masonry on FlashList 2. Tab bar 72 high with a navy active icon. A build-time flag `features.mysteryCoins` in `app.config.ts` (on in development and preview, off in production). The coin art from Penpot |
| Card (change 3) | Golden star, rating, review count, struck MRP and "% off" on every card face (Discover, Liked, a bag piece, a closet piece). Brand line. The Size guide as a third face (S-13), shown only when the product has a chart. Reviews on the back (S-12) from Core's `productReviews`, with customer photos that open bigger |
| Top bar and joining (changes 1 and 2) | WOMEN / MEN with the profile icon for guests too. No JOIN NOW. The coins pill behind the flag, showing 0. The Join Shazlo sheet (S-09) at every place a guest is stopped |
| Start and account (changes 5 and 7) | Welcome kept as it is. The four-swipe lesson (S-02 to S-05) with Skip, once per device, on the same swipe gesture as Discover. Sign in, sign up with gender and age, Forgot password, Check your inbox |
| Liked and closets (changes 9 and 10) | Pinterest-style boxes in Liked, My Closets and a closet (parity placement). A closet: Select all, the total in the button, straight to the bag. Share with Edit / View. Join |
| Bag and checkout (change 8) | Size chips on each line, no quantity stepper, one piece per size (a stepper from 1 to 5 was added on 2026-12-22, after the PR review). A sold-out size greyed with a red border. Review, addresses with Home / Work / Other and pick mode, order placed |
| Orders and profile | Aligned to S-35, S-36, S-40 and S-42. Profile rows for feedback (opens a prefilled mail), terms and privacy. Sign out goes to Welcome |

**The sign-up fix:** new sign-ups failed against today's Core. Core requires a plausible `birthYear` and the consent versions it publishes, but the app sent `'1'/'1'` and no birth year. Fixed:

- The consent versions are read from `publicConfig` at the moment the person accepts the terms, and sent unchanged.
- The age from S-07 is sent as a birth year, and checked (13 or over) before the email account is created.
- A new Google account is asked its age.
- Gender is sent.

New GraphQL operations: `ConsentVersions`, `ProductReviews`, `ViewerGender`, `BagSizes` (queries only; no new mutation). New dependency: `@shopify/flash-list` 2.3 (JavaScript only, no new native build).

## 2. How it was checked

- **Automated:** codegen with no drift, typecheck, ESLint with the layer rules, Prettier (`--end-of-line auto`), and Jest as CI runs it. Result: **1,237 of 1,237 tests in 96 files pass** (753 in 73 files on `main`). Coverage: 91.2% of statements, 88.1% of branches (P4b: 90.1% and 86.3%).
- **Build process:**
  - 22 work packages in five waves. After each wave, a gate ran every check and fixed what broke before the next wave started.
  - An integration pass removed dead code: Button `accent`, `goldStart`/`goldEnd`, `ctaSmall`/`cta`, the flip alias, `closetCard.initial` and `joinGate.join`.
- **Adversarial review:**
  - Eight reviewers read the diff, one per area. A second agent per area tried to refute each finding.
  - 20 findings: 19 confirmed, 18 of them distinct; 1 refuted. 6 were major and 12 minor.
  - All 18 were fixed, each with a test that fails without the fix.
  - A third agent per area then tried to break each fix. All were marked resolved, and the full gate passed again.
- **Not run:** anything on a phone (section 5).

## 3. Found on the way

1. **Sign-up was broken against today's Core.** See section 1.
2. **A failed size change could drop a piece from the bag without saying so.** A size change is a remove then an add. If the add failed and the put-back failed too, the bag only said "You are offline". Now:
   - The bag says plainly that the piece left it ("The size could not change, and … left your bag.").
   - Any failed change refetches the bag and its sizes.
   - While one change is on its way, every other line's chips are disabled.
3. **Two places stacked a second tab bar.** These were Add to bag from a closet or a closet piece, and Close / Not now on a closet invite. Back then landed on a stale Discover. They now use `router.dismissTo`, and navigation tests check that the root stack holds one `(tabs)`.
4. **Pick sizes could get stuck.** If one ticked piece had no size left (all sold out or already in the bag), Add never enabled, and that blocked the other pieces. Such pieces can no longer be ticked, Select all skips them, and the count and total leave them out. Also fixed:
   - The "already in your bag" reason now shows in the alert that survives going to the bag.
   - A failed batch is counted by pieces, not calls.
   - Recycled tiles no longer flash the previous photo.
5. **An address edited during checkout was not re-quoted.** Pick mode now offers Edit, and an edit to the address already on Review kept Core's old quote, so the order went to the old address. The review now asks Core again when the saved address changed since the quote was asked for. The check compares every field the form edits.
6. **The terms were accepted silently.** The app read the consent versions only at the end of sign-up, and on `consent_outdated` it fetched them again and resent without asking. That recorded agreement to terms the person never saw.
   - The versions are now read when the person ticks the box, and sent unchanged.
   - If Core says they changed, Check your inbox (or Finish sign-up) shows the box again with the links. Nothing is sent until the person ticks it.
7. **Smaller fixes:**
   - The bar says "Remove N sold-out item(s) to check out" when no size can fix a line.
   - "% off" no longer shows with no number below 1%, and never reads 100%.
   - Size guide in the bag and every TextField now have a real 48 dp touch target (Android ignores `hitSlop` on a TextInput).
   - The lesson announces each step to TalkBack and moves focus to the new card.
   - An empty deck that is offline shows Try again, and reloads when the app comes back to the front. It no longer shows a skeleton under a "Keep swiping" banner.
   - A failed Me.gender read is retried.
   - Checkout's Change link is in ink, as S-31 draws it.
8. **WOMEN flashed for a MEN customer at launch.** Discover now remembers each person's last collection on the phone, tagged with a short uid hash. The value can follow the gender the person gave, so it is removed on every way out of the identity: sign-out, revoked, deleted (`signOutOfDevice` in `bootstrap.ts`, with a test). `architecture.md` section 7 and sign-out step 7 now say so.

## 4. Decisions to confirm

Made with you (2026-12-21):

- **Scope:** everything, in three phases.
- **Fidelity:** match the design fully.
- **Coins:** behind a flag.
- **Dark mode:** follows the phone, plus a Profile toggle.
- **Bag:** follows the design (size chips, one piece per size, two calls until `cartSetVariant`: add then remove since the PR review).
- **Core:** a separate Core session.
- **Guests:** the Join Shazlo sheet everywhere a guest is stopped.

Made by me (the README's list, plus these from the build):

- **Masonry:** parity placement (item i in column i % 2). It is the only rule that reproduces S-22 and S-24.
- **No tab bar** on a closet piece, a bag piece, and Your orders (S-25, S-30, S-35). They are stack screens in the app.
- **Gender** at sign-up starts with nothing chosen.
- **Older bag lines** with a quantity above 1 show "Qty N".
- **Closet:** "Clear" shows once every addable piece is ticked.
- **Pick mode** for addresses puts a 2 px navy ring on the chosen card.
- **S-23 chips** are 6 dp apart.
- **Share** keeps Edit / View as radio rows.
- **S-25** keeps ink segments.
- **Lesson copy:** S-04 ships the design's line, "It goes straight to My Bag. Pick the size there." It contradicts the deck, where the size is picked on the card first. A suggested replacement: "Pick a size on the card, then swipe up."
- **Back buttons** now read "Back", not "Back to bag" and similar. ScreenHeader takes a `backLabel` if you want those back.
- **Guest switching accounts:** a guest who picks MEN and then signs in to a different existing account starts on that account's collection. That is WOMEN until Me.gender answers.
- **A closet piece already in the bag:** when every size left is already in the bag, the piece shows no checkbox, and nothing yet says why.
- **Terms box:** when the terms change between sign-up and verification, the box comes back on Check your inbox, not on the form.

## 5. What is NOT verified

- **Anything on a phone:**
  - The swipe release on the UI thread: Discover and the lesson now share one gesture hook, and Jest mocks Reanimated.
  - BottomSheet with the keyboard and edge to edge.
  - FlashList masonry scrolling.
  - TalkBack on the new controls.
  - The coin art: it is 75×57, so it looks slightly soft at 32×24 on 3× screens.
- **Deployed Core:** the tests use the app's simulators and fixtures.
- **Maestro flows:** none were written, as in P3 to P4b.

## 6. Known gaps and release blockers

- **Release blocker, new:** sign-up now collects gender and age. The privacy policy and the Play data-safety form must say so before a production release.
- **Release blocker, Phase B:** S-43 Delete account (required by Google Play).
- **Release blockers from P4b:**
  - `www.shazlo.store/.well-known/assetlinks.json` for the App Links.
  - The website's blank `/p/…` page.
- **Core gaps, each shipping its fallback** ([core-asks.md](core-asks.md)):
  - `cartSetVariant`: add then remove (it was remove then add until the PR review).
  - The subtotal of what can be bought.
  - Return details and `Order.deliveryAddress`: no return line or address block on an order.
  - `feedbackSubmit`: mail.
  - "Cancelled by you".
  - Last names: one-letter initials.
  - Size and brand filters.
  - The size a reviewer bought.
  - Coins: the pill shows 0.
  - Closet previews: covers load every item.
  - Image sizes: fixed tile heights.
  - Duplicate closet names: checked on the phone.
- **Phase B:**
  - S-15 Mystery coins sheet.
  - S-16 Filters and the pills row, S-18 Change filters.
  - S-37 Return items.
  - S-38 Stores and S-39 a store's deck.
  - S-41 Feedback.
  - S-43 Delete account.
  - Closet Rename and Delete.
  - The plan is [phase-b-plan.json](phase-b-plan.json).
- **Phase C:**
  - Dark mode and the Appearance row.
  - Roboto Mono.
  - A dark Discover tile.
  - These need a new development build.
- **Jest notice:** "A worker process has failed to exit gracefully". It was there before Phase A, comes from the tests that mount the whole app, and fails nothing.
