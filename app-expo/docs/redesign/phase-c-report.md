# Redesign Phase C: report

Written 2026-12-22. Branch `app/redesign`, everything in `app-expo/`. The plan is [phase-c-plan.json](phase-c-plan.json). Its six open questions (D1–D6) took their stated defaults, listed in [README.md](README.md) under Phase C. Nothing in Core was changed.

Nothing is committed: the commit is yours.

**This phase changes native code. It needs a new development build before it can be seen on a phone** (section 5).

## 1. What was built

Change 4 of the design, "Ink and paper": the whole app in dark, following the phone, with a Light / Dark / System choice in Profile.

| Part | What it holds |
| --- | --- |
| Colours | `lightColors` and `darkColors` in `src/ui/tokens/colors.ts`, with the same 80 keys in the same order. Nine new roles split the overloaded ones (tile, soonChip, soonChipText, coinMark, lessonArrow, blockedText, toastText, guideBox, viewerPill). 21 keys are the same in both themes (photos, the card front's chips, Welcome, the coin, shadows). `darkWashes` gives the deck a flat ink wash. Every light value is unchanged, and a test pins them |
| Theme | `src/ui/theme`: `AppThemeProvider` resolves Light, Dark or System on the first render (MMKV reads synchronously, so a forced Dark never flashes light) and tells native UI through `Appearance.setColorScheme`. Components read colours through `useColors()`, `makeStyles()` and `useWashes()`. The choice is the prefs key `appearance.colorScheme` |
| Kit | Every primitive and pattern that draws a colour follows the theme. Text fields get a paper cursor and amber selection handles in dark. Status pills have no border in either theme |
| Shell | `application/ThemedNavigation.tsx`: the navigation theme, an explicit status bar per scheme (light icons on Welcome in both themes), and the root view's background through `expo-system-ui`. `application/tabBar.tsx`: the tab bar, its badge, and a dark Discover tile |
| Screens | Every screen of S-01 to S-43, plus the join sheet, the join gate, Diagnostics and the review photo viewer. 76 files outside the theme now read colours through it. Every toast label moved to `toastText` |
| Profile | An Appearance row after Addresses ("Appearance, System"), opening a sheet with Light, Dark and System |
| Native | `userInterfaceStyle: 'automatic'`, `expo-system-ui`, `expo-splash-screen` (white in light, `#0E0B09` in dark, the wordmark 150 wide) and Roboto Mono for order numbers and the version line |
| Guard | An ESLint rule: only `src/ui/tokens` and `src/ui/theme` may import the static palettes. Tests may, to pin values |

New packages: `expo-system-ui`, `expo-splash-screen`, `@expo-google-fonts/roboto-mono`, all through `npx expo install`.

## 2. How it was checked

- **Automated:** typecheck, lint with the layer rules and the new palette guard, Prettier, and Jest. **2,132 of 2,132 tests in 135 files pass** after the review fixes (Phase B ended at 1,747 in 118), with no `console.error`, `console.warn` or act warnings. Coverage of the configured scope (infrastructure, application, session and feature domains, `.ts` only): statements 93.14%, branches 91.04%, functions 87.85%, lines 93.48%.
- **Two colour sweeps on every converted screen, light and dark:**
  - `findLightOnlyColours` finds any colour that only the light palette has.
  - `diffColours` compares a light and a dark render and reports every colour that did not change, outside the subtrees the design keeps. This catches a missed `#FFFFFF` card, `#111111` text or `#143A5E` label, which the first sweep cannot see.
- **A full dark smoke test** (`src/test/darkRoutes.test.tsx`) runs both sweeps on 26 routes (20 at first; 6 added in the review) through the real router (/, Stores, Liked, Bag, Closets, Profile, Welcome, sign-in, sign-up, verify email, finish sign-up, About, Help, Feedback, Filters, Orders, Addresses, Review, Delete account, a store deck, and from the review Liked card, product, the swipe lesson, Diagnostics, a closet invite and Page not found). It also checks that the screen's own background is `#0E0B09` (`#000000` on Welcome). All 26 pass.
- **The palette guard was proved:** importing `lightColors` in a feature fails lint with the guard's message; the same import in `src/ui/theme` or a test does not; a domain file importing React still fails.
- **`npx expo install --check`** lists 11 packages a patch behind (expo, expo-router, react-native and others). Phase C did not touch them; upgrading them is a separate decision.
- **Not run:** anything on a phone (section 5).
- **Adversarial review (2026-12-22):**
  - Six reviewers covered the theme and kit, the app shell, Discover, closets and Liked, bag and checkout, and account with orders and stores. A second agent tried to refute each finding.
  - 3 findings, all minor, none refuted, all fixed with tests:
    1. On Help, the "Common questions" card had no fill in dark mode. It is now the card colour, #1A1512.
    2. The `diffColours` test helper skipped unpaired nodes when the light and dark trees differed in shape. It now reports them. All 53 suites that use it still pass, so it was not hiding any colour that should have changed.
    3. The dark smoke test said it covered every route but covered 20. It now covers 26: Liked card, product, the swipe lesson, Diagnostics, a closet invite and Page not found were added. The account-gated routes it leaves out draw the same join gate as routes it already covers, and its header says so.
  - Discover, closets and Liked, and bag and checkout had no findings.
  - The final gate passed: codegen with no drift, typecheck, lint, Prettier, and 2,132 of 2,132 tests.

## 3. Found on the way

1. **A static import of `expo-system-ui` crashes an older build.** The module loads its native side as soon as it is imported. The shell checks that the native module exists, then loads it inside a try/catch, so an old development build keeps working with the old background.
2. **Four tokens had no use left:** `divider`, `textDisabled`, `soldOutTextDeep` and `onAccent`. They were deleted from both palettes. So were the deprecated `colors` and `washes` aliases, once nothing read them.
3. **Welcome is black in both themes.** Its root now has a `welcome-screen` test id so the smoke test can leave it out of the diff on purpose.
4. **Roles that were wrong only in dark:** the Help mail icon and contact card, the toast labels, the lesson arrow, the blocked bar's text and the coin's mark. Each moved to the right token, with the same light value.
5. **Order numbers** were in the phone's monospace. They are now in Roboto Mono, once the new build is installed.

## 4. Decisions to confirm

- **D1, the dark values the design does not draw.** These are proposals: the photo placeholder, sold-out and viewer pill fills `#241D19`; sold-out deep text `#FF9A94`; return text `#FFB08A`; viewer text `#FAB62A`; the toast `rgba(58, 48, 42, 0.96)` with `#FFFCE3`; success `#81C784`; skeletons `#1A1512` and `#241D19`. Each is one line in `darkColors` and one in `tokens.test.ts`.
- **D4, the launch screen.** White in light, `#0E0B09` in dark (option A). Option B is black in both, to match Welcome.
- **D5, field borders in dark.** `#4A3F37` as drawn, which is 1.8:1 on a field. The role of `#6E6253` on the dark page is still unknown: Penpot was not connected.
- **D6, the dark Discover tiles** are generated, not exported from Penpot. They can be replaced by the real exports later with no code change.
- **Smaller ones:**
  - Closet More options: the Delete row's trash icon stays `danger`, like its label. The other reading of the dark spec makes it `dangerStrong`.
  - The Appearance row's icon, `contrast`, is not one of the kit's glyphs.
  - In light, the status bar has dark icons over the lilac deck wash on Discover, the store deck and the lesson.
  - Android cannot colour the scroll indicator on the card's back.

## 5. What is NOT verified

Anything on a phone. **First make a new development build:** `npx expo run:android`, or `eas build --profile development --platform android`. Check the splash on a preview or release build. The fingerprint `runtimeVersion` changes, so this cannot go out as an OTA update. Until the new build is installed, an older build ignores the phone's dark setting, shows no splash, and draws order numbers and the version line in the default font.

Then check:

1. With Appearance on System, the app follows the phone's dark setting, including a change while the app is open. After a forced Dark, choosing System on a light phone does not stay dark for a frame.
2. Light and Dark in Profile switch at once and survive a restart, with no white first frame.
3. A switch does not recreate the activity: a half-typed field keeps its text.
4. Status-bar icons are light on ink and on Welcome, dark on white, also inside bottom sheets and the delete dialog. They are readable over the lilac wash on Discover, the store deck and the lesson in light. If not, add a light `StatusBarOverride` there in light only.
5. The navigation bar, with 3-button and gesture navigation, after an in-app switch. If it is wrong, consider `expo-navigation-bar`.
6. Alerts and the keyboard follow the in-app choice.
7. Order numbers and the version line are in Roboto Mono.
8. The dark splash, on a preview build.
9. No white flash between screens or behind the keyboard.
10. The dark Discover tile on the `#17120E` tab bar.
11. The Android 12+ circular mask does not clip the splash wordmark.
12. The cursor and selection handles are visible on `#1A1512` fields in dark, and the system selection box is readable.

Also not checked: the dark S-29 and S-30 boards against the bag card fill `#1A1512`.

## 6. Known gaps and release blockers

- **A new development build** is needed before anyone can see dark mode (section 5).
- **Penpot:** D5's `#6E6253` and the real dark Discover tiles wait for the Penpot plugin.
- **Tests that rely on internals:** the status-bar tests read React Native's private `StatusBar._propsStack`. A React Native upgrade could break them without any change in behaviour.
- **Returnable until** (`ReturnLine` on an order) is tested on its own: Core's order query has no `returnable` fields yet, so no screen can draw it.
- **Outdated packages:** `npx expo install --check` lists 11 packages a patch behind, unchanged by this phase.
