# Redesign: build plan

Written 2026-12-21. Branch `app/redesign`. Source: Penpot file **"Shazlo app — new design"** (v1, 15 Dec 2026). It has 43 screens S-01…S-43 on page "01 · App", every screen again in dark on page "02 · Dark mode", and the colours, type, icons and components on page "00 · Cover & Kit".

The design is the old shopper app redrawn screen by screen, with ten numbered changes on top. Change 6 does not exist.

| # | Change | Screens |
| --- | --- | --- |
| 1 | Mystery coins pill on the top bar | S-10, S-15 |
| 2 | Today's top bar, coins included | S-10, S-11 |
| 3 | Card: golden star, rating, reviews, original price, % off | S-10, S-11, S-14, S-19, S-25, S-30, S-39 |
| 4 | Dark mode, "Ink and paper" | page 02 |
| 5 | Launch page kept as today's | S-01 |
| 7 | Four-swipe lesson with Skip | S-02 to S-05 |
| 8 | Sold-out size: greyed out, red border | S-28 |
| 9 | Select many in a closet, add to bag | S-24 |
| 10 | Pinterest-style boxes in Liked and Closets | S-20, S-22, S-24 |

## How this was mapped

1. Ten readers compared every design screen, the kit and the dark page with `app-expo` and Core's schema.
2. Ten checkers then tried to refute each claim. They confirmed about 890 and corrected 137.
3. The results are in [`specs/`](specs/), one file per group. Each screen has its exact values (colours, type, spacing, copy), what differs from the app, the Core API it needs, and the checker's corrections at the end of the file.
4. Those files are what the builders work from.

## Decisions

Made by the user on 2026-12-21:

- **Scope:** everything, in three phases (A, B, C below).
- **Fidelity:** every built screen is brought in line with the design. The Penpot file is now the source of truth. Anything Core lacks goes to [core-asks.md](core-asks.md).
- **Mystery coins:** built now, behind a feature flag. Core has no coins.
- **Dark mode:** follows the phone, with a Light / Dark / System choice in Profile.
- **Bag:** follows the design, except for quantity. Size chips on each piece and one line per size. Changed by the user on 2026-12-22, after the review of PR #132: people can buy two or more of the same size, so a stepper on each line sets how many of the size, from 1 to 5 (the design has none; 5 was agreed on 2026-12-16, Core allows 20). Adding a size that is already in the bag from another screen does not add another: it says the size is there and that the number can be changed there. Until Core has an atomic `cartSetVariant`, a size change is an add then a remove (changed 2026-12-22 in the review of PR #132: removing first could lose the piece).
- **Core work:** a separate Core session builds [core-asks.md](core-asks.md). The app builds against what Core has today and uses the fallbacks described there.
- **Guests:** the Join Shazlo sheet (S-09) opens everywhere a guest is stopped: Discover swipes, Liked buttons, bag, checkout, closets and orders. There is no JOIN NOW pill.

Made by me (say if any should change):

- The swipe lesson (S-02–S-05) runs once per device. After signing out, Welcome's Start swiping goes straight to Discover.
- Welcome (S-01, change 5) keeps app-expo's current wall of photos. Its geometry and shading already match the design. The design's wall uses about 11 other photos whose rights are unknown.
- Masonry (change 10) uses FlashList 2's `masonry` with parity placement (item i goes in column i % 2) and the design's fixed tile heights. S-24 matches only parity, and S-22 matches parity with the spec's height cycle, so Liked (S-20), My Closets (S-22) and a closet (S-24) all use it. The ui `Masonry` keeps a `shortest` option. It adds a JavaScript dependency and needs no new native build.
- The design's main button is 54 high with radius 12 (radius 14 in the lesson), with a 16/600 label. A filled destructive button is added for Delete my account.
- The coins flag is set at build time (`app.config.ts` extra), on in development and preview, off in production. The pill shows 0 until Core has `Me.coinBalance`.
- Two-letter initials stay one letter until Core has last names.
- Until Core has `feedbackSubmit`, Send feedback opens the mail app, prefilled.
- Rename and Delete closet join Leave under More options. Core has had them since #131, and the P4b decision was to add them once Core did.
- The store deck (S-39) lives inside the tabs, so the tab bar stays, with Discover active. Its exits are the ones drawn: the tab bar, and WOMEN or MEN, which switch the collection and go to Discover. Android's Back returns to Stores.
- One collection (WOMEN, MEN or All) per person, shared by Discover, Stores and every store deck, and remembered on this phone across launches. It is forgotten on every way out of an identity: sign-out, a revoked token, deletion.
- A closet's More options is a bottom sheet with the closet's name: Rename, Delete, Leave and Cancel, by role (decision D15).

Made by the user on 2026-12-22:

- **Filters (S-16) follows options book A-SW-12 · 3, "Sheet with a side rail"**, not the full page built in Phase B. It is a tall sheet over the dimmed deck: the title and an X, a rail of filter types on the left (Show, Price, Shops, Category, Colour, Fabric; Size joins after Show once Core has a size filter, core-asks #8), each but Show counting its picks, and the chosen type's content on the right. Clear all and Show results are pinned at the bottom. The X, a tap on the dimmed deck and Android Back close it without applying.
  - Kept: the draft that applies only on Show results, dropping picks the collection does not offer, the 20-per-list cap and its note, the price fields settling on apply, the chips for Category, Colour and Fabric, the price slider, a store's deck leaving Shops out, loading, failed and offline with Try again, opening on a pill's type, and guests.
  - Shops: a search field ("Search 24 shops") that narrows the list on the phone, the local shops with their city (Core has no area), then BIG LABELS. A shop's photo is its logo, else its first photo, else its initial.
  - Renamed: "Brand" is "Shops" and "Color" is "Colour", in the sheet and on the deck's pills. Reset is "Clear all".
  - The collection is not in the sheet: by the user's request (2026-12-22), only the deck's top bar chooses it, WOMEN or MEN. The sheet offers what that collection has. All is no longer offered anywhere; Core and the filters store still accept it, so a person whose remembered collection is All sees neither tab underlined until they tap one.
  - Discover keeps the lilac wash on MEN as on WOMEN, as the design draws it (S-11), and dark stays flat ink. By the user's choice on 2026-12-23 this replaces the slate blue of 2026-12-22. Changing the collection edits the draft, asks Core for that collection's options and drops the picks it does not offer; Show results applies it with the rest, and the X, the dimmed deck and Back apply nothing. Clear all keeps it. It is the collection, not a pick, so it has no count. A store's deck keeps it too. Opening from a pill chooses that pill's type; the Filter button chooses Show. While the options cannot load, Show is the one type left in the rail, above the message and Try again.
  - The button says "Show results" until Core can count the matches (core-asks #17); the book's "Show 84 pieces" needs that count.
  - Colours: the sheet and the chosen rail row use `card`, the rail `surfaceSoft` (a step darker than the sheet in dark), the badges `brandSoft`, the bar `brand`.

Made on 2026-12-24, after the user found the app's look too generic and unlike the design:

- **The card's details show the MRP struck through and the % off** beside the selling price, when there is a discount, by the user's request. The design (S-12) shows the price alone.
- **The card's details header shows the rating and the number of reviews**, by the user's request; the design (S-12) has no rating there. Stars and Reviews appear only when Core has 3 or more approved reviews, so `seed_demo_catalog` now adds demo reviews and size charts.
- **The tab bar's 18 under the icons is where the home indicator goes**, so a phone's bottom inset takes its place instead of being added to it.
- **The card's details and size-guide faces fill the whole card**, by the user's request. The design (S-12, S-13) stops them at 600 high; on a taller phone the next card's name and price showed underneath.
- **A store's name longer than five letters takes two lines at 13** on its deck (S-39). The design only draws "ZARA" at 28; shrinking a long name to fit left it unreadable on a phone.
- **Every piece offers Add to bag only**, as the design draws it, by the user's decision. The app no longer opens a label's site. A piece Core does not sell (a label's, with no shop behind it) answers "This piece cannot be added to the bag."
- **Icons are the design's own**, not the closest icon-font glyph. `scripts/kit-icons.py` draws them from the shapes on the kit's icon sheet (and the screens, where they differ: profile, filter, the three dots), at the line weight each screen uses, into `assets/design/icons/`; `ui/primitives/Icon` tints them, so no new native module or build is needed. The tab bar uses them too. WhatsApp keeps its own logo. Four are drawn to match but are not on the sheet: a struck eye, copy, open-elsewhere and the Appearance half circle (and the stepper's minus). To change an icon or add a size, edit the script and run it.

## A bug found on the way (fixed first)

**New sign-ups fail against today's Core.** Since #102, Core's `completeSignUp` requires a plausible `birthYear` (minimum age 13) and only the consent versions published in `publicConfig` (`2026-11-21`). The app sends `'1'/'1'` and no birth year (`src/session/consent.ts:9`, `src/session/signUpActions.ts:171`), so both email and Google sign-up are refused. The fix reads the versions from `publicConfig`, sends the age from S-07 as a birth year, checks the age before the email account is created, and asks a new Google account for its age.

## Phases

### Phase A: the ten changes, and every built screen matched to the design

| Group | Screens | Main work |
| --- | --- | --- |
| Foundations | kit | Colour and type tokens from the kit; Button 54/12 and a danger variant; TextField 46/10; Divider; chips; tab bar 72 high with a navy active icon; feature flags; FlashList masonry; shared sheets moved to `ui/patterns` |
| Card | S-10, S-11, S-14, S-19, S-25, S-30 | Change 3 (rating, MRP, % off), brand line, Size guide link, short-photo variant for S-25/S-30, a third card face for the Size guide (S-13), reviews on the back (S-12) |
| Top bar and joining | S-09, S-10, S-11 | Changes 1 and 2: WOMEN / MEN, coins pill (flag), profile for guests too, no JOIN NOW; the Join Shazlo sheet at every guest gate |
| Start and account | S-01–S-08 | Change 7, the four-swipe lesson; sign-in, sign-up with gender and age, Forgot password, the sign-up fix |
| Liked | S-20, S-21 | Change 10 masonry; Add to closet and Add to bag on tiles |
| Closets | S-22–S-27 | Change 10 covers; change 9: Select all, a total in the button, straight to the bag; share Edit / View; join |
| Bag and checkout | S-28–S-34 | Change 8; size chips, and since 2026-12-22 a quantity stepper; review, addresses with Home / Work / Other, order placed |
| Orders and profile | S-35, S-36, S-40, S-42 | Alignment; Profile rows (feedback, terms, privacy); sign out to Welcome |

### Phase B: the screens app-expo does not have

S-15 Mystery coins sheet (flag) · S-16 Filters and the filter pills row · S-37 Return items · S-38 Stores and S-39 store deck · S-41 Give your feedback · S-43 Delete account, with re-authentication (required by Google Play, so a release blocker) · Rename and Delete closet.

**Built (2026-12-21).** The plan is [`phase-b-plan.json`](phase-b-plan.json). Every open question in its `decisionsNeeded` (D1 to D16) took its stated default:

- D1 Filters has Show, Price, Category, Fabric, Colour and Brand; each pill scrolls to its section; no Size until Core has a size filter.
- D2 A pill whose filter is set, and the Filter button when any is, take S-16's selected-chip look.
- D3 Reset clears everything but Show; nothing reaches Discover until Show results.
- D4 Price, category, fabric, colour and brand last until the app closes or someone else signs in; the collection is remembered per person.
- D5 All is a collection like Women or Men; with All, neither WOMEN nor MEN is underlined.
- D6 Discover, Stores and a store deck share one collection and one set of filters; a store deck leaves Brand out. WOMEN or MEN in the top bar drops the picks the new collection does not offer, as Show in Filters does (specs/sheets.md S-16 Risks).
- D7 A store deck's exits are as drawn (above).
- D8 Start swiping again in a store deck restarts the whole feed (Core has no per-store restart), and every deck starts over (a hidden one once it is in front).
- D9 'You have seen it all' is the one copy for an empty filter too, with Change filters.
- D10 Return items shows on every delivered order and lists every piece until Core says which can go back; the reason goes as its English label.
- D11 Send feedback needs a rating or a message; the topic is optional; it opens the mail app.
- D12 Google accounts re-authenticate through Google's picker, email accounts with a password step in the same dialog; an account with both uses Google.
- D13 The deletion dialog keeps the design's copy, to be checked by legal with the privacy policy before release.
- D14 After deleting, straight to Welcome.
- D15 Closet More options is a bottom sheet (above).
- D16 Email sign-in to an account deleted in the last 10 minutes says so; Google sign-in quietly ends as a fresh guest (a known gap).

### Phase C: dark mode (change 4)

- **Colours:** split overloaded tokens, then a `darkColors` palette with the same keys. The colour map was walked from all 43 board pairs: 116 light-to-dark pairs.
- **Theme:** an `AppThemeProvider` with a Light / Dark / System preference in MMKV, plus `useColors` and `makeStyles`. Then convert about 47 files that build styles from the static colours.
- **Status bar and navigation:** the status bar and the navigation theme follow the theme.
- **Assets:** a dark Discover tab tile.
- **Profile:** an Appearance row.
- **Native build:** `userInterfaceStyle: 'automatic'` and `expo-system-ui` change native code. **Phase C needs a new development build.**

**Built (2026-12-22).** The plan is [`phase-c-plan.json`](phase-c-plan.json) and the report is [`phase-c-report.md`](phase-c-report.md). Every open question in its `decisionsNeeded` (D1 to D6) took its stated default:

- D1 The dark values the design does not draw are proposals from its own rules: the photo placeholder, status-pill fills for sold out, return and viewer, and the skeletons are `#241D19` or `#1A1512`; the toast is `rgba(58, 48, 42, 0.96)` with `#FFFCE3` text; sold-out deep text `#FF9A94`, return text `#FFB08A`, viewer text `#FAB62A`, success `#81C784`. Each is one line in `darkColors`.
- D2 The Appearance choice is a phone setting: it stays after sign-out and deletion.
- D3 Profile has an Appearance row right after Addresses, for guests and customers. It opens a sheet with Light, Dark and System, in that order; a tap applies at once and closes the sheet; System is the default.
- D4 The launch screen is white in light and `#0E0B09` in dark, with the amber wordmark 150 wide (option A).
- D5 Field and outlined-button borders keep the design's `#4A3F37` in dark (1.8:1 on `#1A1512`). The role of `#6E6253` on the dark page was not checked: Penpot was not connected.
- D6 The dark Discover tiles are generated from today's tile (the same S on `#241D19`, paper when idle and amber when active), because the Penpot export could not run.

**Phase C needs a new development build** (`npx expo run:android`, or `eas build --profile development --platform android`), and the splash is checked on a preview or release build. The fingerprint `runtimeVersion` changes, so no OTA update can carry it.

## How each phase is checked

| Check | Command |
| --- | --- |
| Codegen has no drift | `npm run codegen` |
| Types | `npm run typecheck` |
| Lint, with the layer rules | `npm run lint` |
| Formatting | `npx prettier --check --end-of-line auto .` (on Windows: plain `npm run format` flags CRLF checkouts) |
| Tests | `npx jest --ci` |

- **Baseline on `main`:** typecheck, lint and 753 of 753 tests pass.
- **Changed behaviour:** each phase adds tests for it, and an adversarial review follows each phase.
- **Not checked here:** anything on a phone.
