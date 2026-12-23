# start

## Group findings

GROUP S-01..S-09 (Start and account). Design read from Penpot page "01 · App" (light) and "02 · Dark mode". All screens are 390x844 with no status bar drawn. All type is Inter.

1. HOW ONBOARDING IS WIRED TODAY
- Discover sends a new device to Welcome. src/app/(tabs)/index.tsx:18-23 calls router.replace('/welcome') while prefs.onboardingDone is false (application/onboarding.ts:9-11).
- Welcome (src/app/(onboarding)/welcome.tsx:9):
  - Start swiping does router.push('/how-it-works').
  - I have an account calls useFinishOnboarding().signIn (application/onboarding.ts:23-26). It sets the pref, does router.replace('/'), then router.push('/sign-in'), so Sign in opens as a modal over Discover.
- How it works (src/app/(onboarding)/how-it-works.tsx:5-6): Skip and Start swiping both call startSwiping. That sets the pref and does router.replace('/'), which opens Discover with the 'woman' collection.
- The (auth) group is a modal stack (app/_layout.tsx:43). Sign in, sign-up and verify close through useCloseSignIn (application/closeSignIn.ts), which returns to whatever was under the modal.
- A guest's up- or down-swipe calls onJoin (features/feed/screens/DeckScreen.tsx:96-112). The route sends that to router.push('/sign-up') (app/(tabs)/index.tsx:28). So S-09 does not exist: the guest lands straight on S-07.

2. WHERE THE SWIPE LESSON (change 7) MUST LIVE
- Features may not import each other, not even through index.ts (eslint.config.js:20-25). ui/ may not import features.
- The deck's gesture code is in features/feed: classifySwipe (domain/classifySwipe.ts:28-48) and TopCard's pan and fly-off (components/SwipeDeck.tsx:88-225).
- So build SwipeLessonScreen in features/feed/screens and export it from features/feed/index.ts. Render it from (onboarding)/how-it-works.tsx with onDone={startSwiping}.
- Extract TopCard's pan, fly-off and spring-back into a hook inside features/feed (for example useSwipeCard(onRelease)). Both the deck and the lesson use it, and the thresholds come from classifySwipe, so the lesson feels exactly like the deck.
- Do NOT reuse SwipeDeck, useDeck or deck.swipe. They feed the swipe queue and send swipeEventsRecord to Core for a fake product.
- Do NOT reuse ProductCardFront. It draws brand, size chips, MRP and % off, Share, info, photo segments and tap zones, with a fade padded 90 at the top. The lesson card is a different, simpler 240x340 card (spec under S-02).
- The lesson needs no Core data. Bundle the photo (Penpot image fill "jeans_240x340", 480x680 JPEG, on shape b52a743b-8e21-8095-8009-1936251753fe) and use static strings.

3. SHARED AUTH FORM VALUES DIFFER FROM app-expo's PRIMITIVES (used by S-06, S-07, S-08, S-09)

| Element | Design | app-expo today |
|---|---|---|
| Field | 46 high, radius 10, 1px inner stroke #C7C7CC, value 15/400 #111, padded 14 | ui/primitives/TextField.tsx:30,93-104: 48 high, radius 12, border #AEAEB2 (colors.borderControl), 14 |
| Field label | 14/600 lh1.2 #111, 5 above the field | label 13/600, gap 6 |
| Error | stroke 1.5 #A63A0A; warning-triangle icon 15; text 14/400 #A63A0A, gap 6 | colors.danger #A33A06, 1px; icon 14; caption 13; gap 4 |
| Primary button | 54 high, radius 12 (14 in the lesson), #143A5E, label 16/600 | Button primary: 52, label 15 |
| Secondary button | white, inner stroke #C7C7CC, radius 12; height 48, 50 or 52; label 15 or 16/600 | Button secondary: 52, label 15 |
| Divider | lines 1px #EFEFF2 (colors.tabBorder); label 13/400 #6B6B72 | AuthParts Divider: #ECECEF, label 12 ('fine'), gap 12 |
| Inline link | 14 or 15 /400, #111, underlined | (no difference noted) |

Changing TextField, Button or Divider changes every form in the app (addresses, checkout, closets). Decide this once for all groups, not per screen.

4. GENDER AND AGE (S-07)
- Core already takes them:
  - schema.graphql:186-192: input CompleteSignUpInput { termsVersion: String!; privacyVersion: String!; firstName: String! = ""; birthYear: Int = null; gender: UserGender! = UNSPECIFIED }
  - schema.graphql:568-573: enum UserGender { WOMEN MEN OTHER UNSPECIFIED }
  - schema.graphql:254-261: type Me { … gender: UserGender! }
- Codegen already has them (infrastructure/graphql/gql/graphql.ts:69-75).
- The app does not send them:
  - session/signUpActions.ts:84 and :171 type and send only firstName plus CONSENT_VERSIONS.
  - session/api/completeSignUp.ts:20 takes only those three fields.
  - The comment in SignUpScreen.tsx:46-49 ("Core's completeSignUp does not take them") is stale.
- For email sign-up, gender and age have to be held in memory with firstName from S-07, through S-08, until completeSignUp.
- Core stores birthYear, not age. Compute birthYear = current year − age (it can be off by one year).
- The design's helper text says gender "Sets which collection you see first". DeckScreen.tsx:55 hard-codes useState('woman'). Seed it from Me.gender: MEN → 'man', otherwise 'woman'.

5. DARK MODE (change 4, phase C), "Ink and paper" values for these screens
- Page background #0E0B09. The Discover-style purple gradient becomes flat #0E0B09.
- Surface (bottom panel, sheet, fields, secondary buttons): #1A1512.
- Soft circle: #241D19.
- Strokes, pills and grabber: #4A3F37. Hairlines: #2E2622.
- Text: primary #FFFCE3, secondary #D9CFC2, tertiary #B5AA9C.
- Primary button #FAB62A with label #17120E. Selected states (current step pill, selected gender, checked box) are #FAB62A; the tick and selected label are #17120E.
- Lesson arrow icon: #FAB62A.
- Error: stroke and icon #E8875A, text #FFB08A.
- Scrim: #000000 at 0.60 (light is 0.45).
- Unchanged in dark: the lesson card and its overlays, and the whole Welcome screen.
- app-expo has no theming today: colors.ts is static and app.config.ts:77 sets userInterfaceStyle 'light'.

6. NO CORE GAPS IN THIS GROUP
- Sign-in, Google and verification are Firebase on the phone, plus startSession and completeSignUp in Core (schema.graphql:264-265).
- "Forgot password?" needs Firebase Auth's sendPasswordResetEmail, which is not a Core operation. The app has no wrapper for it yet: grep finds no reset function in src.

7. TESTS THAT WILL BREAK
- test/onboarding.test.tsx:39-55 expects the header "How it works".
- test/routes.test.tsx:46 maps '/how-it-works' to 'How it works'.
- features/account/__tests__/accountScreens.test.tsx and signUpScreens.test.tsx cover the current screens.

## S-01 · Welcome — matches

**Route:** /welcome (src/app/(onboarding)/welcome.tsx); shown by src/app/(tabs)/index.tsx:18-23 on a device without onboardingDone

**Files:** app-expo/src/app/(onboarding)/welcome.tsx, app-expo/src/features/account/screens/WelcomeScreen.tsx, app-expo/src/application/onboarding.ts, app-expo/src/app/(tabs)/index.tsx, app-expo/src/ui/primitives/Button.tsx, app-expo/assets/design/welcome/01.jpg..10.jpg, app-expo/assets/design/logo-tagline.png

### Changes
- **Change 5** (in app: yes). Evidence: WelcomeScreen.tsx:32-37 and :75-91 use the design's wall geometry: 690 wide, 3 columns, gap 16, tiles 230 high with radius 18, offset (-150,-120), rotated -22°, opacity 0.4. That gives a wall centre of (195,364), the same as Penpot (group 690x968, bounding box at (-306,-214), rotation 338°). The shade at :49-53 has the same stops (#000 0.35 → 0.55 at 0.55 → 0.92). Buttons are gold #F6C752 and outlineLight rgba(255,255,255,0.6). Flow is the same: welcome.tsx:9 Start swiping → /how-it-works; I have an account → onboarding.ts:23-26 → /sign-in.
  - Build: Nothing for change 5. Only point Start swiping at the new lesson route if it is renamed (welcome.tsx:9).
- **Change 4** (in app: no). Evidence: The dark board differs only in the board fill (#FFFFFF → #0E0B09), which sits under the #000 background, so nothing visible changes. There is no theming in the app (colors.ts is static).
  - Build: Keep Welcome identical in both themes: #000 background, light status bar.

### Other differences
- [minor] Button height — design: 54 (both buttons, radius 14) — app: 56 (Button.tsx:59 gold, :66 outlineLight)
- [minor] Gap between the two buttons — design: 14 (698+54=752 → 766) — app: 12 (WelcomeScreen.tsx:91)
- [minor] Space under the last button — design: 24 from the screen bottom (820 → 844) — app: paddingBottom 44 plus the bottom safe-area inset (WelcomeScreen.tsx:91)
- [minor] Logo size — design: 262x103 at (63,305), centre y 356.5 — app: 260 wide x 102 (LOGO_WIDTH_DP 260, WelcomeScreen.tsx:29), centred in the space above the buttons (centre about 349 at 844)

### Specs

Background #000000 full screen.
Photo wall: 12 photos (3 columns x 4 rows, two photos repeat). Tiles 219.3x230, radius 18, gaps 16. Wall 690x968, rotated -22°, opacity 0.40, wall centre (195,364).
Shade: full screen, linear top→bottom, #000000 at 0.35 (0) → 0.55 (0.55) → 0.92 (1).
Logo: image 'Shazlo, swipe to style' (gold wordmark plus 'SWIPE TO STYLE'), 262x103 at (63,305).
Buttons: x 24, width 342, height 54, radius 14.
- 'Start swiping' at y 698: fill #F6C752, label Inter 17/600 lh1.2 #111111, goes to S-02.
- 'I have an account' at y 766: transparent fill, 1px inner stroke #FFFFFF at 0.6, label 17/600 #FFFFFF, goes to S-06.
24 below the last button. No other copy on screen.

### Core API
- Nothing from Core. 'Onboarding seen' is a device pref. — yes — application/onboarding.ts (MMKV PREF_KEYS.onboardingDone); no GraphQL

### Risks
- If the bottom padding is lowered to the design's 24, keep it above the Android gesture bar: add it to the safe-area inset, do not replace the inset.
- 'I have an account' marks onboarding done before the person signs in (onboarding.ts:23-26). Backing out of Sign in lands on Discover, not Welcome. The design's flow only says 'Back → back'.

## S-02 · How to swipe · 1 of 4 (the lesson screen; steps 2-4 are S-03..S-05) — needs-changes

**Route:** /how-it-works (src/app/(onboarding)/how-it-works.tsx). Keep it, or rename it to /how-to-swipe and update welcome.tsx:9 and the tests.

**Files:** app-expo/src/app/(onboarding)/how-it-works.tsx, app-expo/src/features/account/screens/HowItWorksScreen.tsx, app-expo/src/application/onboarding.ts, app-expo/src/features/feed/components/SwipeDeck.tsx, app-expo/src/features/feed/domain/classifySwipe.ts, app-expo/src/features/feed/index.ts, app-expo/src/lib/i18n/en.json (howItWorks.*), app-expo/src/test/onboarding.test.tsx, app-expo/src/test/routes.test.tsx

### Changes
- **Change 7** (in app: partly). Evidence: Already there: the route, Skip/Start swiping → startSwiping (how-it-works.tsx:5-6 → onboarding.ts:16-21: set pref, replace('/') = Discover · Women), and the four step titles and bodies (en.json howItWorks.tips.like/pass/bag/save, word for word the design's copy). Missing: today's screen is one scrolling list of 7 tips (HowItWorksScreen.tsx:17-25, 31-63) on white, with one Skip and one Start swiping. It has no card, no steps, no step counter and no Next. Swiping is not taught on a card.
  - Build: 1. Screen: add SwipeLessonScreen({onDone}) in features/feed/screens and export it from features/feed/index.ts. The route renders <SwipeLessonScreen onDone={startSwiping}/>. Delete HowItWorksScreen and its export, and the tap/pinch/info tip strings.
2. Steps: state step 0..3, from a STEPS table:
- LIKE: arrow-forward, filled heart, 'LIKE'
- DISLIKE: arrow-back, close (X), 'PASS'
- CART: arrow-up, bag outline, 'BAG'
- SAVE: arrow-down, filled bookmark, 'CLOSET'
3. Controls: Skip (every step) → onDone. Next → step+1. On step 4 the button reads 'Start swiping' and calls onDone.
4. Card swipe: make the card draggable. Extract TopCard's pan, fly-off and spring-back (SwipeDeck.tsx:96-169) into a shared feed hook and classify the release with classifySwipe. A release that classifies as the step's action flies off (220 ms, 700 dp, as in the deck) and advances; on step 4 it finishes. Any other release springs back.
5. Resting pose: show the step's pose as an idle hint animation (looped nudge in the direction, stamp and finger visible). The design is a still: right +58 px and +8°; left −58 px and −8°; up −36; down +36.
6. Card: a new LessonCard (spec below), not ProductCardFront. Bundle the photo; static title, price and rating.
7. No Core: no useDeck, no swipe queue, no swipeEventsRecord.
8. Accessibility: give the card accessibilityActions like SwipeDeck.tsx:201-211, limited to the step's action. Skip needs a ≥48 dp target.
9. Strings: new i18n keys lesson.counter '{{n}} of 4', lesson.next 'Next', lesson.start 'Start swiping', lesson.skip 'Skip', lesson.tryIt.{like,pass,bag,save}, lesson.stamp.{like,pass,bag,save}. Reuse howItWorks.tips.{like,pass,bag,save}.{title,body}.
10. Tests: update test/onboarding.test.tsx:39-55 and test/routes.test.tsx:46.
- **Change 4** (in app: no). Evidence: There is no theming. The dark board on page 02 swaps colours only.
  - Build: Phase C dark values:
- Background: flat #0E0B09 (no gradient).
- Counter and Skip: #FFFCE3.
- Bottom panel: #1A1512, shadow unchanged.
- Step pills: current #FAB62A, others #4A3F37.
- Arrow circle #241D19; arrow #FAB62A.
- Title #FFFCE3, body #D9CFC2, hint #B5AA9C.
- Button #FAB62A, label #17120E.
- Card, stamp and finger unchanged.

### Other differences
- [major] Background and layout — design: Discover's purple gradient at the top with a white bottom panel from y 470 (radius 24) — app: plain white page, title 'How it works' and a list (HowItWorksScreen.tsx:68-85)
- [minor] Skip — design: 16/600 #FFFFFF, right edge x 366, y 28, step counter '1 of 4' on the left — app: 15/500 #111111 at the top right, padded 10/12, no counter (HowItWorksScreen.tsx:36-40, 69-70)

### Specs

Lesson layout, shared by S-02..S-05 (absolute screen coordinates). Only the card pose, icons and copy change per step.
BACKGROUND: linear top→bottom #5F5770 (0), #9C94AC (0.130, 110 px), #D8D3E0 (0.284), #F4F2F7 (0.427), #FFFFFF (0.569, 480 px). Same as DeckScreen.tsx:220-221.
TOP ROW: '1 of 4' Inter 13/600 lh1.2 letter-spacing 0.4 #FFFFFF at (20,30). 'Skip' 16/600 lh1.2 #FFFFFF, right-aligned to x 366, y 28; goes to S-10.
DEMO CARD:
- 240x340, radius 22, placeholder #EDEDF0, drop shadow 0 10 28 #111111 at 0.16. Rest position: centre (195,256), top-left (75,86).
- Photo full-bleed (cover).
- Bottom shade: the last 120 px, linear #000 at 0 (0) → 0.5 (0.45) → 0.84 (1).
- Title 'Mid Rise Barrel Jeans' 14/500 lh1.25 #FFFFFF, box 120 wide (2 lines), left 14, bottom 9.
- Right column, right inset 14: rating row 14 high, '4.6' 11/600 #FFFFFF then a star 11 #FAB62A, gap 3, top at card y 284. Price '₹2,999' 20/600 lh1.2 letter-spacing -0.5 #FFFFFF, right-aligned, top at card y 302 (14 from the bottom).
- Stamp: 92 circle, fill #FFFFFF at 0.18, 3 px inner stroke #FFFFFF, centred, top at card y 96. Icon 44, white. Below it a label 15/700 letter-spacing 2.4 #FFFFFF, centred, top at card y 196.
- Finger: 56 circle, #FFFFFF at 0.95, shadow 0 6 18 #000 at 0.25, centred, top at card y 226. Icon: pointing hand 28, outline #111111 stroke 1.6.
BOTTOM PANEL (static, not a modal): y 470 → 844 (374 high), #FFFFFF, top corners 24, shadow 0 -8 24 #111111 at 0.08.
- Step pills at y 498, x from 24: 6 high, radius 3, gap 6. Current pill 22 wide #143A5E, others 6 wide #D1D1D6.
- Icon circle 46 #F2F2F4 at (24,524); arrow 22 stroke 1.8 #111111.
- Title 24/700 lh1.15 letter-spacing -0.5 #111111 at x 84 (14 right of the circle), vertically centred on the circle (y 532).
- Body 15/400 lh1.45 #4A4A50 at (24,588), width 342.
- Hint 13/400 lh1.4 #6B6B72 at (24,622).
- Button (24,756) 342x54, radius 14, #143A5E, label 16/600 #FFFFFF. This equals Button primary size='large'. 34 from the bottom.
STEP 1 (S-02):
- Card centre (253,264), rotated +8°.
- Stamp: filled heart, label 'LIKE'. Arrow: right.
- Title 'Swipe right to like'. Body 'We learn your taste from every swipe.'
- Hint 'Try it: drag the card to the right, or tap Next.'
- Button 'Next' goes to S-03. Skip goes to S-10.

### Core API
- Nothing from Core. The lesson card is bundled demo data and must not record swipes. — yes — No operation. Do not call swipeEventsRecord / swipeRecord (schema.graphql:273-276).

### Risks
- Reusing SwipeDeck or useDeck would queue LIKE/DISLIKE/CART/SAVE events for a product id that is not real. Keep the lesson's gesture separate from the queue.
- Refactoring TopCard's gesture into a shared hook touches the deck (P2/P3 tests in features/feed/__tests__). Keep the fly-off and spring-back timings identical.
- The design is static, so the loop or idle hint animation (card nudge, finger path, stamp fade) is not specified. Ask, or keep it subtle and honour reduce-motion.
- The photo must be exported from Penpot (image fill 'jeans_240x340' on shape b52a743b-8e21-8095-8009-1936251753fe) and its rights confirmed, as with the Welcome photos.
- Android back on steps 2-4 is not specified (no back arrow in the design). Suggest BackHandler: previous step, and Welcome on step 1.

## S-03 · How to swipe · 2 of 4 — needs-changes

**Route:** Same screen as S-02, step index 1 (no separate route)

**Files:** app-expo/src/features/account/screens/HowItWorksScreen.tsx, app-expo/src/app/(onboarding)/how-it-works.tsx, app-expo/src/lib/i18n/en.json (howItWorks.tips.pass)

### Changes
- **Change 7** (in app: partly). Evidence: Copy exists: en.json howItWorks.tips.pass = 'Swipe left to pass' / 'You will see fewer pieces like it.' It is shown as a list row, not as a step (HowItWorksScreen.tsx:19).
  - Build: Step 2 of SwipeLessonScreen (see S-02): action DISLIKE, the card flies off to the left, then Next goes to step 3. Skip → onDone.
- **Change 4** (in app: no). Evidence: No theming in the app.
  - Build: Dark values as S-02. Current pill #FAB62A is the second pill.

### Other differences

### Specs

As S-02, with:
- Counter '2 of 4'.
- Card centre (137,264), rotated −8° (352°).
- Stamp: X icon, white stroke 2.2, round caps. Label 'PASS'.
- Step pills: 6, 22 (current, #143A5E), 6, 6, at x 24/36/64/76.
- Arrow: left (arrow-back).
- Title 'Swipe left to pass'. Body 'You will see fewer pieces like it.'
- Hint 'Try it: drag the card to the left, or tap Next.'
- Button 'Next' goes to S-04. Skip goes to S-10.

### Core API
- Nothing from Core — yes — No operation

### Risks
- Same as S-02.

## S-04 · How to swipe · 3 of 4 — needs-changes

**Route:** Same screen as S-02, step index 2

**Files:** app-expo/src/features/account/screens/HowItWorksScreen.tsx, app-expo/src/lib/i18n/en.json (howItWorks.tips.bag)

### Changes
- **Change 7** (in app: partly). Evidence: Copy exists: en.json howItWorks.tips.bag = 'Swipe up to add to bag' / 'It goes straight to My Bag. Pick the size there.' It is a list row (HowItWorksScreen.tsx:20).
  - Build: Step 3 of SwipeLessonScreen: action CART, the card flies up, then Next goes to step 4. In the lesson an up-swipe must not check guest status, sizes or the bag (no canUpSwipe and no join sheet).
- **Change 4** (in app: no). Evidence: No theming in the app.
  - Build: Dark values as S-02.

### Other differences

### Specs

As S-02, with:
- Counter '3 of 4'.
- Card unrotated at top-left (75,50), i.e. moved up 36.
- Stamp: shopping bag outline, white stroke 2. Label 'BAG'.
- Step pills: 6, 6, 22 (current), 6, at x 24/36/48/76.
- Arrow: up.
- Title 'Swipe up to add to bag'. Body 'It goes straight to My Bag. Pick the size there.'
- Hint 'Try it: drag the card up, or tap Next.'
- Button 'Next' goes to S-05. Skip goes to S-10.

### Core API
- Nothing from Core — yes — No operation

### Risks
- The body copy 'It goes straight to My Bag. Pick the size there.' contradicts the deck. A size is picked on the card first, and up with no size picked says 'pick a size' (DeckScreen.tsx:101-104). p3-report.md:72 and p4-report.md:72 already flag this. Ask the owner for new copy, for example 'Pick a size on the card, then swipe up.'
- For a guest the real up-swipe opens the join sheet (S-09). The lesson should not say it needs an account.

## S-05 · How to swipe · 4 of 4 — needs-changes

**Route:** Same screen as S-02, step index 3; its button finishes onboarding

**Files:** app-expo/src/features/account/screens/HowItWorksScreen.tsx, app-expo/src/app/(onboarding)/how-it-works.tsx, app-expo/src/application/onboarding.ts, app-expo/src/lib/i18n/en.json (howItWorks.tips.save, howItWorks.start)

### Changes
- **Change 7** (in app: partly). Evidence: Copy exists: howItWorks.tips.save = 'Swipe down to save' / 'Keep it in a closet to decide later.' howItWorks.start = 'Start swiping'. Today's Start swiping (HowItWorksScreen.tsx:60) already calls onDone → startSwiping (onboarding.ts:16-21: set pref, replace('/') = Discover, collection 'woman' = S-10 Women).
  - Build: Step 4 of SwipeLessonScreen: action SAVE. The card flying off downwards calls onDone, and so does the 'Start swiping' button. No closet sheet and no Core call.
- **Change 4** (in app: no). Evidence: No theming in the app.
  - Build: Dark values as S-02.

### Other differences

### Specs

As S-02, with:
- Counter '4 of 4'.
- Card unrotated at top-left (75,122), i.e. moved down 36. Its bottom (462) sits 8 above the panel.
- Stamp: filled bookmark, white. Label 'CLOSET'.
- Step pills: 6, 6, 6, 22 (current), at x 24/36/48/60.
- Arrow: down.
- Title 'Swipe down to save'. Body 'Keep it in a closet to decide later.'
- Hint 'Try it: drag the card down, or tap Start swiping.'
- Button 'Start swiping' (342x54, radius 14, #143A5E, 16/600 white) goes to S-10 Discover · Women. Skip goes to S-10.

### Core API
- Nothing from Core — yes — No operation

### Risks
- Same as S-02.
- For a guest, the deck's real down-swipe needs an account (DeckScreen.tsx:108-112). The lesson teaches it without saying so. That is acceptable; the join sheet covers it later.

## S-06 · Sign in — needs-changes

**Route:** /sign-in (src/app/(auth)/sign-in.tsx), modal stack

**Files:** app-expo/src/app/(auth)/sign-in.tsx, app-expo/src/features/account/screens/SignInScreen.tsx, app-expo/src/features/account/components/AuthParts.tsx, app-expo/src/application/closeSignIn.ts, app-expo/src/ui/primitives/TextField.tsx, app-expo/src/ui/primitives/Button.tsx, app-expo/src/ui/tokens/typography.ts, app-expo/src/lib/i18n/en.json (signIn.*)

### Changes
- **Change 4** (in app: no). Evidence: No theming in the app. On page 02 only colours change.
  - Build: Phase C dark values:
- Background #0E0B09.
- Title, labels, values and links #FFFCE3; subtitle and footer lead #D9CFC2; divider label #B5AA9C; hairlines #2E2622.
- Fields and the Google button #1A1512 with stroke #4A3F37.
- Error stroke and icon #E8875A, error text #FFB08A.
- Sign in button #FAB62A, label #17120E.

### Other differences
- [major] 'Forgot password?' link under the password field — design: 'Forgot password?' 15/400 #111 underlined at (16,484), 15 below the error line — app: missing (SignInScreen.tsx:109-135). There is no password-reset code anywhere in src.
- [minor] Title — design: 'Sign in to Shazlo' 28/700 lh1.2 (33.6) letter-spacing -0.4 — app: display 30/700 lh36 letter-spacing -0.6 (typography.ts:18)
- [minor] Subtitle — design: 15/400 lh1.2 #4A4A50, 6 under the title — app: body 14/19 textSecondary, gap 8 (SignInScreen.tsx:94, 158)
- [minor] Continue with Google — design: 358x48, radius 12, inner stroke #C7C7CC, label 15/600 #111, no Google logo — app: secondary compact: 48, radius 12, #C7C7CC, label buttonSmall 14/600 (SignInScreen.tsx:99-105)
- [minor] Divider — design: lines #EFEFF2; 'or with email' 13/400 #6B6B72 (text box 90 wide, line gap 4) — app: lines #ECECEF, label 12/16 ('fine'), gap 12 (AuthParts.tsx:63-73, 106-107)
- [minor] Fields and labels — design: label 14/600, field 46 high, radius 10, stroke #C7C7CC, value 15/400, text inset 14 — app: label 13/600, field 48, radius 12, border #AEAEB2, value 14 (TextField.tsx:30, 93-104)
- [minor] Error under the field — design: stroke 1.5 #A63A0A; warning triangle 15 (stroke 1.8); gap 6; 14/400 #A63A0A; copy 'That password doesn't match this email.' — app: 1px #A33A06; warning-outline 14; gap 4; caption 13; copy 'That email and password don't match.' (en.json signIn.errors.wrongCredentials)
- [minor] Sign in button — design: 358x54, radius 12, #143A5E, label 16/600 — app: primary 52, label 15/600
- [minor] Footer — design: 'New to Shazlo?' 15/400 #4A4A50, gap 5, 'Create an account' 15/400 #111 underlined; row at y 796, 26 from the bottom — app: body 14 with an InlineLink at 14 (SignInScreen.tsx:146-148)
- [minor] Header logo — design: image 100x29 at (145,32); back hit area 40x40 at (8,24), chevron 24 stroke 2 at x 16 — app: logo 28 high x ~97 (AuthParts.tsx:7-10); back 48x48 with marginLeft -12, so the icon also sits at x 16

### Specs

Background #FFFFFF.
HEADER: Back hit area (8,24) 40x40 with chevron-left 24, stroke 2 #111111, at (16,32); goes back. Logo image (wordmark) 100x29 at (145,32), centred.
HEADING:
- 'Sign in to Shazlo' 28/700 lh1.2 letter-spacing -0.4 #111111 at (16,96).
- 'Keep your likes, bag and orders on every phone.' 15/400 lh1.2 #4A4A50 at (16,136).
GOOGLE: 'Continue with Google' button (16,180) 358x48, #FFFFFF, 1px inner stroke #C7C7CC, radius 12, label 15/600 #111111 centred, no icon. Goes to S-10.
DIVIDER at y 260: 1px lines #EFEFF2 from x 16-146 and 244-374; 'or with email' 13/400 #6B6B72 centred (text top 252).
EMAIL: label 'Email' 14/600 lh1.2 #111111 at (16,292). Field (16,314) 358x46, radius 10, #FFFFFF, 1px inner stroke #C7C7CC; value 15/400 #111111 at x 30 (14 inset).
PASSWORD: label 'Password' at (16,376). Field (16,398) 358x46. Error state: 1.5 inner stroke #A63A0A.
ERROR ROW y 452: warning-triangle icon 15, stroke 1.8 #A63A0A, at x 16; then 'That password doesn't match this email.' 14/400 #A63A0A at x 37.
LINK: 'Forgot password?' 15/400 #111111 underlined at (16,484).
SIGN IN: (16,726) 358x54, radius 12, #143A5E, 'Sign in' 16/600 #FFFFFF. Goes to S-10.
FOOTER: row y 796, 22 high, centred, gap 5: 'New to Shazlo?' 15/400 #4A4A50 + 'Create an account' 15/400 #111111 underlined, which goes to S-07. 26 below the row.
SPACING: label→field 5; field→next label 16; between sections 24-32.

### Core API
- Email/password and Google sign-in — yes — Firebase on the phone, then Core 'startSession: Me!' (schema.graphql:264). Already wired: SignInScreen.tsx:63-81 → session accountActions / signUpActions.continueWithGoogle
- Forgot password — partly — Not a Core operation: Firebase Auth sendPasswordResetEmail(email). No wrapper yet in src/infrastructure/firebase/auth or session; it needs a new action and a 'Check your email' confirmation that the design does not show

### Risks
- The Forgot password flow has no design beyond the link: no screen or toast for 'email sent', and no error states. Ask before building it.
- Changing TextField and Button sizes to the design's values changes every form in the app (see findings, point 3).

## S-07 · Create your account — needs-changes

**Route:** /sign-up (src/app/(auth)/sign-up.tsx), modal stack

**Files:** app-expo/src/app/(auth)/sign-up.tsx, app-expo/src/features/account/screens/SignUpScreen.tsx, app-expo/src/features/account/components/AuthParts.tsx, app-expo/src/session/signUpActions.ts, app-expo/src/session/api/completeSignUp.ts, app-expo/src/session/consent.ts, app-expo/src/features/account/screens/FinishSignUpScreen.tsx, app-expo/src/features/feed/screens/DeckScreen.tsx, app-expo/src/ui/primitives/Checkbox.tsx, app-expo/src/lib/i18n/en.json (signUp.*)

### Changes
- **Change 4** (in app: no). Evidence: No theming in the app.
  - Build: Phase C dark values:
- Background #0E0B09.
- Title, labels and values #FFFCE3; subtitle and consent #D9CFC2; helper and hint #B5AA9C.
- Fields, unselected gender buttons and the Google button #1A1512 with stroke #4A3F37.
- Selected gender #FAB62A with label #17120E. Checkbox #FAB62A with tick #17120E.
- Create account #FAB62A, label #17120E. Hairlines #2E2622.

### Other differences
- [major] Gender choice — design: Label 'Gender', then three 114x46 buttons (gap 8, radius 10): 'Female' / 'Male' / 'Other'. Selected: #143A5E with label 15/600 white. Unselected: white, stroke #C7C7CC, label 15/400 #111. Helper 'Sets which collection you see first. You can switch any time.' 13/400 lh1.35 #6B6B72. — app: missing. SignUpScreen.tsx:46-49 says Core does not take it, which is stale (schema.graphql:186-192).
- [major] Age field — design: Label 'Age', field 120x46 (numeric, sample '21') — app: missing
- [major] Subtitle under the title — design: 'Shop, save closets and order from Ahmedabad brands.' 15/400 lh1.35 #4A4A50 at (16,70), 330 wide — app: missing
- [minor] Title — design: 'Create your account' 24/700 lh1.2 letter-spacing -0.4 at x 56, y 22 — app: title variant 24/600 lh29 letter-spacing -0.3 (typography.ts:22; AuthParts TitleHeader paddingTop 12)
- [minor] Spacing — design: label→field 5, field→next label 16, gender buttons→helper 8, hint→checkbox 12, checkbox→Create account 28 — app: gap 8 between every item (SignUpScreen.tsx:176)
- [minor] Consent sentence — design: 'I agree to the Terms of use and Privacy policy.' 14/400 #4A4A50, no underline, 12 right of the box — app: 'I agree to the Terms and Privacy Policy.' 14 textSecondary, with 'Terms' and 'Privacy Policy' as underlined links (SignUpScreen.tsx:137-142, en.json signUp.agreePrefix/terms/and/privacy)
- [minor] Buttons — design: Create account 54 high / 16/600; Continue with Google 50 high / 16/600 — app: 52 / 15/600 for both
- [minor] Fields — design: 46 high, radius 10, stroke #C7C7CC, value 15, label 14/600 — app: 48, radius 12, #AEAEB2, value 14, label 13/600 (TextField.tsx)

### Specs

Background #FFFFFF.
HEADER: Back hit area (8,18) 40x40 with chevron 24, stroke 2 #111, at (16,26). Title 'Create your account' 24/700 lh1.2 letter-spacing -0.4 #111111 at (56,22).
SUBTITLE: 'Shop, save closets and order from Ahmedabad brands.' 15/400 lh1.35 #4A4A50 at (16,70), width 330 (2 lines).
FIELDS: labels 14/600 lh1.2 #111111. Fields 46 high, radius 10, #FFFFFF, 1px inner stroke #C7C7CC; values 15/400 #111111 inset 14.
- 'First name': label y 122, field (16,144) width 358.
- 'Gender': label y 206. Buttons at y 227, each 114x46, radius 10, gap 8, at x 16/138/260.
  - Selected (sample 'Female'): fill #143A5E, label 15/600 #FFFFFF centred.
  - 'Male', 'Other': fill #FFFFFF, 1px stroke #C7C7CC, label 15/400 #111111.
  - Helper 'Sets which collection you see first. You can switch any time.' 13/400 lh1.35 #6B6B72 at y 281, width 350.
- 'Age': label y 324, field (16,346) 120x46, numeric (sample '21').
- 'Email': label y 408, field (16,430) width 358.
- 'Password': label y 491, field (16,513) width 358. Eye icon 22, stroke 1.6 #111, at x 338 (14 from the field's right). Hint 'At least 8 characters.' 13/400 #6B6B72 at y 568.
CONSENT: checkbox 22x22, radius 4, checked fill #143A5E with a white tick (stroke 3), at (16,596). Text 'I agree to the Terms of use and Privacy policy.' 14/400 #4A4A50 at (50,599).
BUTTONS:
- 'Create account' (16,646) 358x54, radius 12, #143A5E, 16/600 #FFFFFF. Goes to S-08.
- Divider at y 722: lines #EFEFF2, 160 wide (16-176, 214-374); 'or' 13/400 #6B6B72 centred.
- 'Continue with Google' (16,744) 358x50, #FFFFFF, stroke #C7C7CC, radius 12, 16/600 #111111. Goes to S-10.
FOOTER: row y 812, 22 high, centred, gap 5: 'Already have an account?' 14/400 #4A4A50 + 'Sign in' 14/400 #111111 underlined, which goes to S-06.

### Core API
- Send gender and birth year with sign-up — yes — schema.graphql:186-192 'input CompleteSignUpInput { termsVersion: String!; privacyVersion: String!; firstName: String! = ""; birthYear: Int = null; gender: UserGender! = UNSPECIFIED }'; :265 'completeSignUp(input: CompleteSignUpInput!): Me!'; :568-573 'enum UserGender { WOMEN MEN OTHER UNSPECIFIED }'. App side to extend: session/api/completeSignUp.ts:18-21, session/signUpActions.ts:34-39 (EmailSignUpInput), :84 and :171 (deps.completeSignUp), FinishSignUpScreen for the Google path. Map Female→WOMEN, Male→MEN, Other→OTHER.
- Age — partly — Core stores birthYear, not age. Send birthYear = current year − age.
- Open the deck on the chosen collection — yes — schema.graphql:254-261 'type Me { … gender: UserGender! }'. App: DeckScreen.tsx:55 hard-codes 'woman'. Read me.gender: MEN → 'man', otherwise 'woman'.

### Risks
- The design does not say whether gender and age are required or optional. Core accepts neither (gender defaults to UNSPECIFIED, birthYear is nullable). Also decide the age range (minimum age policy) and whether 'Female' should be pre-selected. Ask the owner.
- The privacy policy and Play data-safety form must cover gender and age (ADR 0007 consequences).
- Email sign-up completes only after S-08, so gender and birthYear must be kept in memory with firstName across the verify step. If the app restarts, they are lost, like firstName today (VerifyEmailScreen 'interrupted' path).
- Continue with Google creates the account through FinishSignUpScreen (first name and terms only), which has no design. Decide whether it also asks for gender and age.
- The design's consent sentence has no visible links. Keep the Terms and Privacy links for legal reasons and only align the wording.

## S-08 · Check your inbox — matches

**Route:** /verify-email (src/app/(auth)/verify-email.tsx), modal stack

**Files:** app-expo/src/app/(auth)/verify-email.tsx, app-expo/src/features/account/screens/VerifyEmailScreen.tsx, app-expo/src/session/signUpActions.ts, app-expo/src/lib/i18n/en.json (verifyEmail.*)

### Changes
- **Change 4** (in app: no). Evidence: No theming in the app.
  - Build: Phase C dark values:
- Background #0E0B09.
- Mail circle #241D19, icon #FFFCE3.
- Title #FFFCE3, body #D9CFC2, spam hint #B5AA9C.
- Verified button #FAB62A, label #17120E.
- Resend button #1A1512 with stroke #4A3F37, label #FFFCE3.
- 'Use a different email' #FFFCE3.

### Other differences
- [minor] Mail icon size — design: 32 (stroke 1.8 #111) in a 96 circle #F2F2F4 — app: mail-outline 44 (VerifyEmailScreen.tsx:19); circle 96 is the same
- [minor] Title — design: 'Check your inbox!' 26/700 lh1.2 letter-spacing -0.4, 22 under the circle — app: headline 28/34 letter-spacing -0.5 (typography.ts:20), marginTop 10 + gap 10
- [minor] Email in the body — design: bold 700 in the body colour #4A4A50 — app: bold in #111111 (VerifyEmailScreen.tsx:157)
- [minor] Buttons — design: 'I have verified my email' 54 high, 16/600; 'Use a different email' 15/600 — app: 52 high, 15/600; buttonSmall 14/600 (VerifyEmailScreen.tsx:114-137)
- [minor] Info icon — design: 15, stroke 1.6 — app: 16 (VerifyEmailScreen.tsx:20)

### Specs

Background #FFFFFF. No header and no back button.
MAIL: circle 96 #F2F2F4 at (147,212), centred; envelope outline icon 32, stroke 1.8 #111111.
TITLE: 'Check your inbox!' 26/700 lh1.2 letter-spacing -0.4 #111111, centred, top 330.
BODY: (40,372), width 310, 15/400 lh1.45 #4A4A50, centred. Text: 'We sent a link to ' + the email in 700 (same colour) + '. Open it on this phone, then come back here.'
SPAM ROW: y 452, centred, gap 6: info-circle icon 15, stroke 1.6 #6B6B72, + 'Not there? Check spam or promotions.' 13/400 #6B6B72.
BUTTONS:
- 'I have verified my email' (16,644) 358x54, radius 12, #143A5E, 16/600 #FFFFFF. Goes to S-10.
- 'Send the email again' (16,710) 358x52, radius 12, #FFFFFF, 1px stroke #C7C7CC. Refresh icon 18 (stroke 1.8 #111), gap 8, label 15/600 #111111.
- 'Use a different email': text button 15/600 #111111, centred at y 790. Goes to S-07. 36 below it.

### Core API
- Finish sign-up after verification — yes — 'completeSignUp(input: CompleteSignUpInput!): Me!' (schema.graphql:265). Already called by signUpActions.checkEmailVerified; the verification email is Firebase on the phone.

### Risks
- Exit flow matches: verified closes the modal (useCloseSignIn), which leads to S-10 when sign-up was opened from the deck. 'Use a different email' does replace('/sign-up'). The extra 'interrupted' state (email null) has no design; keep it.

## S-09 · Join Shazlo to shop (join sheet over the deck) — not-built

**Route:** None. A guest's up- or down-swipe calls onJoin, which goes straight to /sign-up (S-07). Should be a sheet over / (tabs)/index.

**Files:** app-expo/src/app/(tabs)/index.tsx, app-expo/src/features/feed/screens/DeckScreen.tsx, app-expo/src/features/feed/components/DiscoverHeader.tsx, app-expo/src/ui/patterns/JoinGate.tsx, app-expo/src/ui/patterns/ShareSheet.tsx, app-expo/src/features/closets/components/SaveToClosetSheet.tsx, app-expo/src/app/liked/[id].tsx, app-expo/src/app/product/[id].tsx

### Changes
- **Change 4** (in app: no). Evidence: No theming in the app.
  - Build: Phase C dark values:
- Scrim #000000 at 0.60.
- Sheet #1A1512, grabber #4A3F37.
- Icon circle #241D19, bag icon #FFFCE3.
- Title #FFFCE3, body #D9CFC2.
- Create account #FAB62A, label #17120E.
- Google button #1A1512 with stroke #4A3F37, label #FFFCE3.
- 'Have an account?' #D9CFC2; 'Sign in' and 'Keep browsing' #FFFCE3.

### Other differences
- [major] Join sheet over the deck — design: bottom sheet over Discover with a scrim (also over the tab bar): Create account, Continue with Google, Sign in, Keep browsing — app: no sheet. DeckScreen.tsx:96-112 calls onJoin and (tabs)/index.tsx:28 does router.push('/sign-up'), opening the full Create account modal. The same happens in liked/[id].tsx:19 and product/[id].tsx:27. architecture.md:331 and :618 call for this sheet. JoinGate.tsx is the full-screen tab gate, not this.

### Specs

Drawn over S-10 (Discover · Women, including the tab bar).
SCRIM: full screen #000000 at 0.45; tapping it goes back (closes the sheet).
SHEET: top at y 373, runs to the bottom (471 high), #FFFFFF, top corners 24. Positions below are inside the sheet:
- Grabber 40x5, radius 3, #D1D1D6, at (175,10).
- Icon circle 72 #F2F2F4 at (159,33); shopping-bag outline icon 26, stroke 1.8 #111111.
- Title 'Join Shazlo to shop' 22/700 lh1.2 #111111, centred, top 120.
- Body 'A free account lets you add to your bag, save closets with friends and order. Your swipes so far come with you.' 15/400 lh1.4 #4A4A50, centred, x 40-350, top 155 (3 lines).
- 'Create account' (16,230) 358x54, radius 12, #143A5E, 16/600 #FFFFFF. Goes to S-07.
- 'Continue with Google' (16,300) 358x52, radius 12, #FFFFFF, 1px stroke #C7C7CC, 16/600 #111111. Goes to S-10.
- Row at y 371, 22 high, centred, gap 5: 'Have an account?' 15/400 #4A4A50 + 'Sign in' 15/400 #111111 underlined, which goes to S-06.
- 'Keep browsing' 15/600 #111111, centred, top 417; goes back. Then 36 to the bottom (add the bottom inset).
The other primitives exist: Button primary/secondary, InlineLink, the ShareSheet modal pattern (ShareSheet.tsx:94: Modal transparent, animationType slide, statusBarTranslucent; handle 40x5 at :183).

### Core API
- Create account, Google and Sign in from the sheet — yes — Same as S-06 and S-07: Firebase on the phone plus 'startSession: Me!' and 'completeSignUp(input: CompleteSignUpInput!): Me!' (schema.graphql:264-265). The Google path uses useSignUpActions().continueWithGoogle (session).

### Risks
- Placement: features cannot import each other. Build JoinSheet plus a useJoinSheet() hook (returning {open, sheet}) in features/account, and compose it in the route like useSaveToCloset (app/(tabs)/index.tsx:17, 31-33). Pass onJoin={join.open} to DeckScreen and render {join.sheet}.
- Sheet actions:
- Create account: close the sheet, then router.push('/sign-up').
- Sign in: close, then router.push('/sign-in').
- Google: run continueWithGoogle in the sheet with a busy state. signed_in: close (stay on the deck = S-10). needs_details: push('/finish-sign-up'). failed: show an error line in the sheet. cancelled: keep the sheet open.
- Keep browsing, a scrim tap and Android back (onRequestClose): close.
- DeckScreen passes the same onJoin to the header's JOIN NOW (DeckScreen.tsx:230). Decide whether JOIN NOW also opens this sheet or still opens S-07 directly, and split the prop if they differ.
- 'Your swipes so far come with you' holds for Create account and Google linking (same uid). It does not hold for Sign in to an existing account, where the guest's data is dropped (architecture.md:330).
- The swipe that triggered the sheet is not resumed after joining. architecture.md:618 expects it; p3-report.md:75 lists it as open. The card snaps back and the person has to swipe again.
- Liked and the shared product (liked/[id].tsx:19, product/[id].tsx:27) also send guests straight to /sign-up. Decide whether they get the sheet too, for consistency.

## Verifier corrections (118 claims confirmed)

- **S-01** [wrong] Status 'matches' and change 5 alreadyInApp 'yes'. Specs: 'Photo wall: 12 photos (3 columns x 4 rows, two photos repeat)'.
  - Corrected: Change 5 is only partly in the app. The geometry, shade, logo, button colours and flow match. The photos do not: the design's wall has 12 different photos, and only one of them is among app-expo's. Building change 5 means exporting about 11 photos from Penpot and confirming their rights.
  - Evidence: Penpot S-01 'Photo wall' (group b52a743b-…-193607cbdc57) has 12 image fills, each with its own image id: jeans, p1506, p1573, p400, p1856, p1087, p401, p2421, p14044, p398, p405, p402. Exported fills: jeans matches app 01.jpg. p1506 is a red satin dress and p1856 is a man in an Iron Maiden tee; neither is in app-expo/assets/design/welcome/01..10.jpg (all studio shots on white). The app uses 10 photos and repeats 01 and 02 (WelcomeScreen.tsx:13-26).
- **S-07** [wrong] Risk: 'Core accepts neither (gender defaults to UNSPECIFIED, birthYear is nullable)… Also decide the age range (minimum age policy)'. coreApi Age: 'partly… Send birthYear = current year − age'.
  - Corrected: Gender is optional, but birthYear is required: Core refuses completeSignUp without a plausible birth year. The minimum age is already set in Core: 13, using the younger end of the possible age (current year − birthYear − 1 ≥ 13). So the Age field is mandatory and the policy is not the owner's to choose. 'birthYear = current year − age' refuses a person who types 13 (youngest possible age 12). Send current year − age − 1, or require age ≥ 14 on the phone.
  - Evidence: shazlo-server/shazlo/users/services.py:95-107 (_check_birth_year: None or implausible → validation_error fields.birthYear; under age → age_below_minimum). shazlo/auth/graphql.py:39-41: 'Optional in the schema so the change stays backward compatible… the service refuses sign-up without it'. users/age.py:9 MINIMUM_AGE_YEARS = 13; :18-21 old_enough. Test: auth/tests/test_complete_sign_up.py:200-209 ('a missing or impossible birth year is refused').
- **S-08** [missed] coreApi: completeSignUp is 'available: yes… Already called by signUpActions.checkEmailVerified'. Findings 6: 'NO CORE GAPS IN THIS GROUP'.
  - Corrected: Core has no gap here, but today's app call is refused by Core, so sign-up does not finish today. The app sends no birthYear and hard-codes consent versions '1'/'1'. Core accepts only the versions it publishes in publicConfig (default '2026-11-21'), so it answers consent_outdated and then validation_error. The app turns both into 'unknown'. The plan needs: (a) read publicConfig.termsVersion/privacyVersion (no app operation reads them today); (b) send birthYear; (c) new failure kinds and copy for age_below_minimum, validation_error(birthYear) and consent_outdated. The design shows no age error state.
  - Evidence: session/signUpActions.ts:171 sends { firstName, ...CONSENT_VERSIONS }. session/consent.ts:9 sets termsVersion '1', privacyVersion '1'. shazlo-server/config/settings/accounts.py:3-8 (other versions refused, consent_outdated; default '2026-11-21'). users/services.py:81-92 (consent checked first). schema.graphql:413-416 PublicConfig { termsVersion, privacyVersion }. The app's publicConfig queries read only paymentMethods (checkout/api/checkoutOptions.ts:11) and webBaseUrl (closets/api/closet.ts:112). session/signUpFailure.ts:37-46 maps every other Core code to 'unknown'. Already open in p2-report.md:65 and p3-report.md:75.
- **S-07** [missed] Gender and age are held in memory through S-08 until completeSignUp (no check of the age before then).
  - Corrected: For email sign-up, completeSignUp runs only after the person verifies on S-08. So an under-age or impossible age is refused only after the Firebase email and password are linked and the email is verified. Check the age on S-07 with Core's rule before startEmailSignUp calls linkEmailPassword.
  - Evidence: signUpActions.ts:157 (pending held until verify), :168-176 complete() runs after verification; users/services.py:102-106 age_below_minimum.
- **S-07** [wrong] Risk: 'Continue with Google creates the account through FinishSignUpScreen (first name and terms only)… Decide whether it also asks for gender and age.'
  - Corrected: This is not optional. The Google path calls the same completeSignUp, so a new Google account is refused without birthYear. FinishSignUpScreen, GoogleDetailsInput and finishGoogleSignUp must collect at least the age. The design sends Continue with Google straight to S-10 with no details screen, so this screen has no design. The same applies to the Google buttons on S-06 and S-09.
  - Evidence: signUpActions.ts:41-44 (GoogleDetailsInput { firstName, acceptedTerms }), finishGoogleSignUp → complete(firstName) (signUpActions.ts ~:291-300); users/services.py:95-101. Penpot S-07 Notes: 'Continue with Google → S-10 Discover · Women'.
- **S-07** [missed] coreApi 'Open the deck on the chosen collection': available yes, 'Read me.gender: MEN → man, otherwise woman'.
  - Corrected: Core has Me.gender, but no app operation selects it. features/feed may not import account, so this needs a new operation: add gender to StartSession and keep it in session state, or add a feed-side me { gender } query. DeckScreen also stays mounted under the (auth) modal, so changing the initial value of useState('woman') would not apply after sign-up. It needs an effect that runs when the session changes.
  - Evidence: session/api/startSession.ts:6-13 selects only id, role; features/account/api/profile.ts:7-9 selects me { firstName, email }; no 'gender' field in any app operation (grep). app/_layout.tsx:43 (auth) presentation 'modal'; DeckScreen.tsx:55 useState<Collection>('woman').
- **S-09** [missed] Risk: 'DeckScreen passes the same onJoin to the header's JOIN NOW (DeckScreen.tsx:230). Decide whether JOIN NOW also opens this sheet…'
  - Corrected: There is no JOIN NOW in the new design. The guest's top bar behind S-09 shows the Mystery coins pill and the profile icon. Once change 2 (S-10 group) lands, the header has no JOIN NOW, and on Discover a guest reaches sign-up through this sheet or Profile. Tests that break: navigation and header tests that expect JOIN NOW, and the DeckScreen onJoin tests.
  - Evidence: Penpot page '01 · App': no text node contains 'JOIN NOW'. S-09 board's 'Top bar' holds WOMEN, MEN, 'Mystery coins' (267,19 63x32 #143A5E) and 'Profile'. App: DiscoverHeader gives guests JOIN NOW instead of the profile icon (features/feed/__tests__/DiscoverHeader.test.tsx:13-25). test/navigation.test.tsx:37-40 ('a guest gets JOIN NOW… which opens Create an account'). DeckScreen.test.tsx:257,268.
- **S-09** [missed] Other guest entry points that go straight to /sign-up: only liked/[id].tsx:19 and product/[id].tsx:27.
  - Corrected: Guests also go straight to /sign-up from Profile, the closet invite link and the RequireAccount/JoinGate gates (bag, orders, addresses, checkout). architecture.md:331 says cart, checkout and addresses should open the Join sheet too. Settle this when deciding where the sheet is used.
  - Evidence: app/(tabs)/profile.tsx:10, app/c/[token].tsx:16, application/RequireAccount.tsx:52 all do router.push('/sign-up'); architecture.md:331.
- **S-02** [wrong] Risk: 'The photo must be exported from Penpot (image fill jeans_240x340…) and its rights confirmed'. Build: 'Bundle the photo'.
  - Corrected: The lesson card's photo is already in the app: it is the same cream-blazer-and-jeans photo as app-expo/assets/design/welcome/01.jpg (752x1172, larger than Penpot's 480x680). Reuse that asset; it needs no new export and its rights are already covered by the Welcome photos.
  - Evidence: Penpot export_shape (mode fill) of b52a743b-8e21-8095-8009-1936251753fe shows the same image as assets/design/welcome/01.jpg. The S-01 wall's 'jeans_219x230' and S-09's 'jeans_358x662' are the same photo.
- **S-02** [missed] Build: extract TopCard's pan/fly-off/spring-back into a shared hook so 'the lesson feels exactly like the deck'; resting pose 'right +58 px and +8°'.
  - Corrected: The deck ties the card's tilt to its drag: 1/20° per dp, so 2.9° at +58 dp. The design's pose is 8° at +58 dp (and −8° on S-03). A shared hook that keeps the deck's rotation cannot reproduce the design's still. The idle-hint pose needs its own rotation, or the owner accepts about 3°.
  - Evidence: features/feed/components/SwipeDeck.tsx:29 ROTATE_DEG_PER_DP = 1/20 and :168 rotate x*ROTATE_DEG_PER_DP. Penpot S-02 'Demo card' rotation 8, centre (253,264) vs rest (195,256); S-03 rotation 352.
- **S-06** [wrong] coreApi Forgot password: 'No wrapper yet in src/infrastructure/firebase/auth or session'.
  - Corrected: There is no src/infrastructure/firebase/auth folder. Firebase auth lives in src/infrastructure/firebase/authPort.ts and firebase.ts (plus google.ts). That is where a sendPasswordResetEmail wrapper would go. The claim that no reset code exists is correct.
  - Evidence: ls app-expo/src/infrastructure/firebase → __tests__, authPort.ts, firebase.ts, google.ts, tokenClaims.ts; grep -i 'passwordreset|resetpassword|forgot' finds nothing relevant.
- **S-02** [wrong] coreApi ref: 'Do not call swipeEventsRecord / swipeRecord (schema.graphql:273-276)'.
  - Corrected: The schema lines are swipeRecord :271, swipeRecordBatch :272 and swipeEventsRecord :275.
  - Evidence: shazlo-server/schema.graphql:271-275.
- **S-06/S-07 (findings 3)** [wrong] Shared form table: 'Divider… app-expo today: AuthParts Divider: #ECECEF, label 12 (fine), gap 12'.
  - Corrected: Only Sign in uses the 12 'fine' label. Create your account passes variant 'caption', so its divider label is already 13, like the design's. In both screens the divider's lines are #ECECEF (colors.border), against the design's #EFEFF2; S-07's otherDifferences does not mention this.
  - Evidence: SignUpScreen.tsx:159 <Divider label=… variant="caption" />; AuthParts.tsx:63 default variant 'fine', :107 line backgroundColor colors.border (#ECECEF); Penpot S-07 'Line' fills #EFEFF2, 'or' 13/400.
