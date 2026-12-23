# profile

## Group findings

Group S-40 to S-43 (Profile and its pages). Of the ten changes, only change 4 (dark mode, page 02) touches these screens. Change 5 matters only as a destination: in the design, Sign out and Delete my account both land on S-01 Welcome. Nothing in the design is about coins, cards, closets or sizes here.

What exists in app-expo:
- Profile (/profile): built. It is a hidden tab inside (tabs), so the tab bar shows under it, as in the design.
- About us (/about): built and close to the design.
- Delete account (/settings/delete-account): only a PendingScreen placeholder. The deletion sequence is not built either. sessionLifecycle.ts:9-11 says it is "Not here yet", and AccountActions (accountActions.ts:18-21) has only signInWithEmail and signOut. The parts it needs do exist: re-auth helpers in infrastructure/firebase/firebase.ts:122-127, wired at application/bootstrap.ts:165-166, and the step order in docs/architecture.md:361-367.
- Give your feedback: no route and no Core API.

Core:
- `accountDelete: Boolean!` exists (schema.graphql:266). It needs a sign-in no older than FIREBASE_MAX_SIGN_IN_AGE_SECONDS, 300 s per architecture.md:88. Otherwise it fails with code `sign_in_stale` (shazlo/auth/session.py:170-174). It is rate-limited to 5 a day per uid and is marked never auto-retry (operationPolicies.ts:44-45).
- schema.graphql has nothing for feedback, support or contact. The only rating mutation, `reviewSubmit(orderItemId: UUID!, rating: Int!, body: String! = "", photoKeys: [String!] = null): Review!`, is tied to an order item, so it cannot be used. The old app sent feedback to a Google Form (app/src/screens/ProfileScreen.jsx:154-161).

Shared pieces to reuse:
- PageHeader (features/account/components/AuthParts.tsx:49-60) already matches the design's header on S-41 and S-42: a 40-44 back area, a 24 chevron and a 22/700 title with -0.4 letter-spacing at x=52.
- The radio chips in AddressEditScreen.tsx:260-275 and 354-366 (navy when selected, bordered otherwise) are the nearest pattern to S-41's topic chips. Lift them into ui/primitives as a Chip.
- Use Modal plus the Alert/sheet patterns already used in features/closets/components/*Sheet.tsx.

Token mismatches that recur across these screens (all minor):
- Design hairline #EFEFF2. The app's colors.border is #ECECEF, while colors.tabBorder is exactly #EFEFF2.
- Design danger #A63A0A. The app's colors.danger is #A33A06.
- Design avatar #143A5E (= colors.brand). The app uses brandDeep #103C64.
- Design empty star and chip border #D1D1D6 (= colors.sheetHandle). Add a semantic name such as starEmpty / chipBorder.
- The design uses Inter 700 for names and headings where the app's title and subheading variants use 600.

Dark mode ("Ink and paper", Phase C), the same values on all four screens:
| Role | Dark value |
|---|---|
| Page background | #0E0B09 |
| Card, dialog, input, secondary-button fill | #1A1512 |
| Hairlines and card borders | #2E2622 |
| Primary text and icons | #FFFCE3 |
| Secondary text (#4A4A50 in light) | #D9CFC2 |
| Tertiary text (#6B6B72 in light) | #B5AA9C |
| Placeholder | #9A8E80 |
| Control and button borders, empty star (#C7C7CC / #D1D1D6 in light) | #4A3F37 |
| Brand fills (avatar, selected chip, primary button; navy in light) | #FAB62A, with text on them #17120E |
| Delete link | #FFB08A |
| Destructive button | #E8875A, label #17120E |
| Warning circle | #E8875A at 16% |
| Scrim | #000 at 0.60 (0.45 in light) |
| Tab bar | #17120E |
| S tile | #241D19 |
| Bag badge ring | #17120E |

Today the app is light-only: app.config.ts:77 sets `userInterfaceStyle: 'light'`, colors.ts has a single palette, and nothing uses useColorScheme. Following the phone needs `'automatic'` plus a themed colour hook.

Appearance choice (Light / Dark / System), which the design does not show:
- Add it as a 7th row in Profile's card, using the same row pattern as Addresses' "2 saved".
- Place it after Addresses: icon Ionicons 'contrast-outline' 22, label "Appearance", detail on the right "System" / "Light" / "Dark" (14/400 #6B6B72), chevron.
- Tapping it opens a bottom sheet with three radio rows (Light, Dark, System).
- The card grows from 342 to 399 (y 100-499) and Sign out moves to y 517-569. That still leaves about 135 dp free above "Delete my account" at y 704, so the bottom block does not move. The rest of the design stays intact.
- Store the choice in local prefs (it is not personal data, so it fits architecture section 9) and show the row to guests too.

Penpot board ids (light): S-40 b52a743b-8e21-8095-8009-193f0903ba86, S-41 …193f56eb051a, S-42 …193f86e5142c, S-43 …193fb3755926. Dark: S-40 …19477d0daafb, S-41 …1947b31ed660, S-42 …1947d42f9567, S-43 …1947f477c802. All y values in the specs are measured from the top of the 390x844 board, which has no status bar. In the app they start under the safe-area top inset.

## S-40 · Profile — needs-changes

**Route:** /profile (app/(tabs)/profile.tsx, a hidden tab so the tab bar shows)

**Files:** app-expo/src/app/(tabs)/profile.tsx, app-expo/src/app/(tabs)/_layout.tsx, app-expo/src/features/account/screens/ProfileScreen.tsx, app-expo/src/features/account/api/profile.ts, app-expo/src/features/account/signUpMessages.ts, app-expo/src/session/accountActions.ts, app-expo/src/lib/i18n/en.json, app-expo/src/ui/tokens/colors.ts, app-expo/src/ui/tokens/typography.ts, app-expo/app.config.ts

### Changes
- **Change 4** (in app: no). Evidence: app.config.ts:77 has userInterfaceStyle 'light'. ui/tokens/colors.ts has one light palette. No useColorScheme or Appearance anywhere in src. ProfileScreen.tsx:188-219 uses static colors.
  - Build: Phase C. Themed tokens: bg #0E0B09; card #1A1512 with border #2E2622; row dividers #2E2622; text and icons #FFFCE3; email, '2 saved' and version #B5AA9C; avatar fill #FAB62A with initials #17120E; Sign out fill #1A1512, border #4A3F37, label #FFFCE3; Delete link #FFB08A; tab bar #17120E, line #2E2622, S tile #241D19, badge ring #17120E. Add the Appearance row described in findings (Light / Dark / System; default System).
- **Change 5** (in app: no). Evidence: Design FLOW: Sign out → S-01 Welcome. The app's signOut (ProfileScreen.tsx:96-103) calls actions.signOut() and stays on Profile, which then shows the guest view (ProfileScreen.tsx:129-141).
  - Build: After actions.signOut() resolves, router.replace('/welcome'). Welcome is the S-01 launch page, kept as it is today.

### Other differences
- [major] 'Give your feedback' row missing — design: Row 3 of the card, between Addresses and About us: speech-bubble icon (square bubble, tail at bottom-left, two text lines), label 'Give your feedback', chevron → S-41 — app: No such row (ProfileScreen.tsx:143-156). No onFeedback prop or route.
- [major] Terms and Privacy rows — design: One row 'Terms and privacy' with a document-with-lines icon and a normal chevron. The design gives it no FLOW target. — app: Two external rows, 'Terms of Service' and 'Privacy Policy', with open-outline icons (ProfileScreen.tsx:148-155) opening TERMS_URL and PRIVACY_URL
- [major] Sign out destination — design: → S-01 Welcome — app: Stays on Profile in its guest state
- [minor] Name — design: Full name 'Riya Shah', 24/700 lh1.2 #111111 — app: firstName only, title variant 24/600 lh29 ls-0.3 (ProfileScreen.tsx:119-121). Core Me has no lastName.
- [minor] Avatar initials — design: 'RS' (first and last initials), 18/600 #FFFFFF on #143A5E — app: First two letters of the first name ('RI') (ProfileScreen.tsx:38-41), 20/600 (line 199), on brandDeep #103C64 (line 195)
- [minor] Email line — design: 14/400 #6B6B72, 3 below the name — app: caption 13/18 textSecondary #4A4A50, gap 2 (lines 122-126, 200)
- [minor] Card and divider colour — design: #EFEFF2 — app: colors.border #ECECEF (line 202, 211)
- [minor] Row chevron — design: 20 box, stroke 1.6, #111111 — app: 18, textTertiary #6B6B72 (lines 74-78)
- [minor] Row detail '2 saved' — design: 14/400 #6B6B72, right edge 10 before the chevron — app: caption 13/18 textTertiary, gap 14 (lines 69-73)
- [minor] Sign out label — design: 16/600 — app: Button 'button' variant 15/600
- [minor] Delete link — design: 15/600 #A63A0A underline — app: buttonSmall 14/600 danger #A33A06 underline (lines 173-177)
- [minor] Version — design: 'Shazlo 4.0.0' 12/400 Roboto Mono #6B6B72; 20 below the Delete text — app: monospace 11 textTertiary (line 219); the footer gap is 6 plus a 40-high touch area

### Specs

390x844, background #FFFFFF. No header or title; the content starts under the safe area. All positions in dp from the board top.

1) Identity row at y24, x16:
- Avatar circle 56x56, fill #143A5E. Initials 'RS' 18/600 Inter #FFFFFF, centred.
- Gap 14, then at x86: name 'Riya Shah' 24/700 lh1.2 #111111 (y30, h29), and under it the email 'riya.shah@example.com' 14/400 lh1.2 #6B6B72 (y62).

2) Card 'Account' at y100, x16, 358x342:
- Fill #FFFFFF, radius 12, 1px inner border #EFEFF2, clip.
- 6 rows, each 56 high plus a 1px #EFEFF2 divider (57 pitch; no divider after the last row).
- Each row: padding-left 16; icon 22x22, stroke 1.6 #111111, at x32; gap 14; label at x68, 15/400 lh1.2 #111111, flex 1; optional right detail 14/400 #6B6B72, right edge at x326; chevron-right in a 20x20 box at x336 (path 5x10, stroke 1.6 #111111); right inset 18.
- Rows in order:
  - 'Your orders' (cube icon) → S-35 /orders
  - 'Addresses' (map-pin icon, detail '2 saved') → S-32 /addresses
  - 'Give your feedback' (square speech bubble with two lines; nearest Ionicons 'chatbox-ellipses-outline', or a custom SVG) → S-41
  - 'About us' (info-circle) → S-42 /about
  - 'Help and support' (question-circle) → /help (no S-number in the design)
  - 'Terms and privacy' (document-text) → no target in the design. Suggested: a sheet with the Terms of Service and Privacy Policy links.

3) Sign out button at y460 (18 below the card), x16, 358x52:
- Radius 12, fill #FFFFFF, 1px inner border #C7C7CC.
- Content centred: log-out icon 18 (stroke 1.8 #111111), gap 8, then 'Sign out' 16/600 #111111.
- → S-01 Welcome.

4) Flexible space.

5) 'Delete my account': centred text at y704, 15/600 #A63A0A with underline → S-43. 20 below it, 'Shazlo 4.0.0' centred at y742, 12/400 Roboto Mono #6B6B72. It sits 15 above the tab bar.

6) Tab bar at y772, 390x72, #FFFFFF with a 1px #EFEFF2 top line. Five 52x48 targets at x21/95/169/243/317, none selected: S tile 30x30 radius 5 #111111; Closets bookmark 26; Stores search 26 (stroke 1.8); Liked heart 26; Bag 26 with an 18 badge (#FAB62A, 1.5 #FFFFFF ring, '3' 10/600 #143A5E).

Guest state: not in the design. Keep the app's JOIN NOW and 'I have an account' view.

Proposed Appearance row: see findings (insert after Addresses).

New i18n strings: profile.feedback 'Give your feedback'; profile.termsAndPrivacy 'Terms and privacy'; profile.appearance 'Appearance' plus its values.

### Core API
- Name, email and address count for the header and the Addresses row — yes — Query.me: Me! { firstName: String!, email: String } and Query.addresses: [Address!]! (used in features/account/api/profile.ts:5-16). Me has no lastName, so 'Riya Shah' and the 'RS' initials cannot be built from Core.
- Sign out — yes — Firebase-only (lifecycle.leave('sign_out')). No Core call.
- Appearance preference — no — Not needed in Core: keep it in device prefs.

### Risks
- 'Terms and privacy' has no target in the design. Decide between a sheet with both links and one legal page, otherwise the Terms and Privacy links get lost.
- Navigating to /welcome after sign-out must not race the session's leaving → guest transition. Navigate only after signOut() resolves, and make sure Welcome's buttons work for the fresh guest.
- Showing the full name needs a lastName in Core's Me. Until then the header shows only the first name, and the initials stay the first name's first two letters.
- Adding the Appearance row lengthens the card. On short phones (667 high) the screen must keep scrolling (the ScrollView with flexGrow already does).

## S-41 · Give your feedback — not-built

**Route:** none (proposed /feedback, a root Stack screen like /about and /help)

**Files:** app-expo/src/app/_layout.tsx, app-expo/src/features/account/components/AuthParts.tsx, app-expo/src/features/addresses/screens/AddressEditScreen.tsx, app-expo/src/features/account/externalLinks.ts, app-expo/src/infrastructure/graphql/operationPolicies.ts

### Changes
- **Change 4** (in app: no). Evidence: The screen does not exist. The app is light-only (app.config.ts:77).
  - Build: Dark values: bg #0E0B09; back icon and title #FFFCE3; intro #D9CFC2; labels #FFFCE3; filled stars #FAB62A, empty #4A3F37; selected chip #FAB62A with text #17120E; other chips fill #1A1512, border #4A3F37, text #FFFCE3; message box fill #1A1512, border #4A3F37, placeholder #9A8E80; Send button #FAB62A, label #17120E.

### Other differences
- [major] Whole screen missing — design: Stars, topic chips, a message and Send feedback — app: No route. Profile has no entry row. The old app opened a Google Form (app/src/screens/ProfileScreen.jsx:154-161).

### Specs

390x844, background #FFFFFF, no tab bar (pushed page). Horizontal padding 20; content width 350.

Header:
- Back target 40x40 at (8,18): chevron-left 24, stroke 2 #111111, icon at (16,26).
- Title 'Give your feedback' at x52, y22: 22/700 lh1.2, letter-spacing -0.4, #111111.
- Reuse PageHeader (AuthParts.tsx:49).

Intro at y74: 'We read every message. Tell us what you love, what is broken, or what you wish Shazlo did.' 15/400 lh1.45 #4A4A50 (2 lines, h44).

20 gap, then label 'How is Shazlo so far?' at y138: 14/700 lh1.2 #111111.

Stars at y176:
- Five filled star glyphs 26x26 (path 18.4x17.4), at x 30, 86, 142, 198, 254 (56 pitch). For example, 46-wide touch targets with a 10 gap from x20.
- Selected: fill #FAB62A. Not selected: fill #D1D1D6 (same filled shape, not an outline). The mock shows 4 of 5 selected.

30 gap, then label 'What is it about?' at y232: 14/700 #111111.

Chips, wrapping, from y258: height 40, radius 20, padding 0 14, horizontal gap about 6 (3-6 in the mock), row gap 8. Two rows: y258 and y306.
- Selected: fill #143A5E, label 15/600 #FFFFFF.
- Others: fill #FFFFFF, 1px inner border #D1D1D6, label 15/400 #111111.
- Single-select. Order: 'Swiping' (selected in the mock), 'Recommendations', 'Closets', 'Checkout', 'Something else'.

22 gap, then label 'Your message' at y368: 14/700 #111111.

Message box at y392 (7 gap), 350x138:
- Radius 10, 1px inner border #C7C7CC, fill #FFFFFF, padding 14.
- Multiline, top-aligned. Placeholder 'I would love it if...' 15/400 #8A8A90.

Flexible space.

Send button pinned at y762, x20, 350x54:
- Radius 12, fill #143A5E, label 'Send feedback' 16/600 #FFFFFF centred.
- 28 from the bottom edge (plus the bottom safe area).
- FLOW: Send feedback → back. Back → back.

Not designed (decide):
- Required fields. Suggested: a rating, or a message of at least 1 character. Disable Send until then; while sending show busy.
- A success toast or 'Thanks' message after going back.
- The error state.
- Keyboard behaviour: wrap the screen in KeyboardAvoidingView so the box and button stay visible.

Strings: feedback.title, feedback.intro, feedback.ratingLabel, feedback.topicLabel, the five feedback.topics.*, feedback.messageLabel, feedback.placeholder, feedback.send.

### Core API
- Submit feedback: rating 1-5, a topic and a message — no — schema.graphql has no feedback, support or contact field. reviewSubmit(orderItemId: UUID!, rating: Int!, body: String! = "", photoKeys: [String!] = null): Review! is tied to an order item and is not usable. Missing, suggested shape: enum FeedbackTopic { SWIPING RECOMMENDATIONS CLOSETS CHECKOUT OTHER }; input FeedbackInput { rating: Int (1-5, nullable if a message alone is allowed), topic: FeedbackTopic!, message: String! (cap length), appVersion: String, platform: DevicePlatform (enum already in the schema) }; Mutation.feedbackSubmit(input: FeedbackInput!): Boolean!, open to guests and customers and rate-limited per uid. Add an entry to operationPolicies.ts (UNSAFE_MUTATION, or take an idempotencyKey).
- Interim with no Core support — partly — Option: mailto:connect@shazlo.store (CONTACT_EMAIL in externalLinks.ts:3) with the topic, star count and message prefilled. Or hide the row behind a flag, as the coins UI is, until Core ships feedbackSubmit.

### Risks
- No Core mutation. The screen cannot really send without new backend work, or a mailto/form fallback that loses the in-app flow.
- The design does not say which fields are required, and has no success, error or offline states.
- A multiline input with a bottom-pinned button on Android needs keyboard handling (KeyboardAvoidingView or adjustResize) so 'Send feedback' does not hide behind the keyboard.
- Free-text feedback is personal data: keep it out of logs and Sentry breadcrumbs.

## S-42 · About us — needs-changes

**Route:** /about (app/about.tsx)

**Files:** app-expo/src/app/about.tsx, app-expo/src/features/account/screens/AboutScreen.tsx, app-expo/src/features/account/components/AuthParts.tsx, app-expo/src/features/account/externalLinks.ts, app-expo/src/lib/i18n/en.json, app-expo/src/ui/tokens/typography.ts

### Changes
- **Change 4** (in app: no). Evidence: AboutScreen.tsx:73-95 uses static light colors. app.config.ts:77 is 'light'.
  - Build: Dark values: bg #0E0B09; back and title #FFFCE3; hairlines #2E2622; story paragraph #FFFCE3; other paragraphs #D9CFC2; 'Made in Ahmedabad' #FFFCE3; link labels #FFFCE3; chevrons #B5AA9C; 'Shazlo Private Limited' #B5AA9C. The gold logo is unchanged.

### Other differences
- [minor] Paragraph size — design: Second paragraph and team line 16/400 lh1.45 #4A4A50 — app: paragraph variant 15/400 lh23.25 textSecondary (typography.ts:32; AboutScreen.tsx:48-56)
- [minor] Story paragraph line height — design: 16/400 lh1.45 (23.2) #111111 — app: lead 16/400 lh24.8 (typography.ts:30)
- [minor] Section heading weight — design: 'Made in Ahmedabad' 16/700 lh1.2 — app: subheading 16/600 lh20 (typography.ts:28)
- [minor] Company line — design: 13/400 #6B6B72, 22 below the last link line — app: fine 12/16 textTertiary, gap 18 (AboutScreen.tsx:64-66)
- [minor] Logo size — design: 204x59, top at y98 — app: 200 wide, about 57.8 high (AboutScreen.tsx:15), top at about y104
- [minor] Gap story to second paragraph — design: 21 — app: 18
- [minor] Instagram row — design: Shown first — app: Hidden while INSTAGRAM_URL is null (externalLinks.ts:5; AboutScreen.tsx:60)
- [minor] Copy — design: Bracketed placeholders ('[Your story: …]', '[What Shazlo does: …]', '[Team line …]') — app: Real copy in en.json about.lead, about.body and about.madeInBody. Keep the app copy.

### Specs

390x844, background #FFFFFF, no tab bar. Padding 20.

Header: back target 40x40 at (8,18), chevron 24 stroke 2 #111111; title 'About us' at x52, y22, 22/700 lh1.2 ls -0.4 #111111 (PageHeader).

Logo: gold 'Shazlo' wordmark image 204x59, centred, at y98. A 1px #EFEFF2 line at y188 across x20-370.

Text blocks:
- Story paragraph at y210: 16/400 lh1.45 #111111.
- 21 gap, then the 'what Shazlo does' paragraph at y278: 16/400 lh1.45 #4A4A50.
- 24 gap, then 'Made in Ahmedabad' at y372: 16/700 lh1.2 #111111.
- 18 gap, then the team line at y410: 16/400 lh1.45 #4A4A50.

Flexible space.

Links block: top line 1px #EFEFF2 at y624. Three rows on a 52 pitch (lines at 624, 676, 728, 780), each with a 1px #EFEFF2 line under it.
- Each row: label at x20, 15/400 lh1.2 #111111, vertically centred; chevron-right in an 18 box at x350 (stroke 1.6 #6B6B72).
- Rows: 'Instagram', 'Website', 'Contact us'. All open externally; the design has no FLOW for them.

'Shazlo Private Limited' centred at y802: 13/400 lh1.2 #6B6B72, about 26 above the bottom edge.

### Core API
- None. Static content and external links. — yes — No Core call needed. Optionally PublicConfig.webBaseUrl: String! for the Website link.

### Risks
- Nothing blocks. Only type-scale tweaks are needed: make the paragraphs 16 with lh1.45 and the heading 700. Changing the shared 'paragraph' or 'subheading' variants would also change Help and other screens, so add About-specific variants or overrides.
- The Instagram URL is still unknown, so the row stays hidden until it is supplied.

## S-43 · Delete account — not-built

**Route:** /settings/delete-account (app/settings/delete-account.tsx). Today a full-screen PendingScreen; the design is a dialog over Profile.

**Files:** app-expo/src/app/settings/delete-account.tsx, app-expo/src/app/_layout.tsx, app-expo/src/app/(tabs)/profile.tsx, app-expo/src/features/account/screens/DeleteAccountScreen.tsx, app-expo/src/session/accountActions.ts, app-expo/src/session/sessionLifecycle.ts, app-expo/src/infrastructure/firebase/firebase.ts, app-expo/src/application/bootstrap.ts, app-expo/src/infrastructure/graphql/operationPolicies.ts, app-expo/docs/architecture.md, shazlo-server/shazlo/auth/graphql.py, shazlo-server/shazlo/auth/session.py, shazlo-server/shazlo/users/services.py

### Changes
- **Change 4** (in app: no). Evidence: The screen is a placeholder (DeleteAccountScreen.tsx:4-8). The app is light-only.
  - Build: Dark values: scrim #000 at 0.60; dialog #1A1512; warning circle #E8875A at 16% with icon stroke #E8875A; title #FFFCE3; body #D9CFC2; lock and note #B5AA9C; Delete button #E8875A with label #17120E; Keep button fill #1A1512, border #4A3F37, label #FFFCE3. Profile behind it uses its own dark values.
- **Change 5** (in app: no). Evidence: Design: Delete my account → S-01 Welcome. Nothing in the app deletes an account yet (sessionLifecycle.ts:9-11).
  - Build: After a successful deletion and the fresh guest start, router.replace('/welcome').

### Other differences
- [major] Presentation — design: Centred dialog over Profile with a scrim. Tap outside → back. — app: A full-screen pushed route showing PendingScreen 'This screen is built in P1 (authentication).' Register settings/delete-account in app/_layout.tsx:57 with presentation 'transparentModal' and animation 'fade', or render a Modal from ProfileScreen.
- [major] Deletion flow — design: Delete my account → sign in again → account deleted → Welcome — app: No accountDelete operation, no re-auth UI, no deletion sequence. AccountActions has only signInWithEmail and signOut (accountActions.ts:18-21).

### Specs

Drawn over S-40 Profile, which stays fully visible behind it with the tab bar. Scrim: full screen, #000000 at 0.45; tapping it goes back.

Dialog: x24, y218, 342x406 (vertically centred), fill #FFFFFF, radius 16. Padding 20 left and right, 26 top, 20 bottom. Contents left-aligned, width 302.
- Warning circle 56x56, fill #FDECE6, radius 28, at (44,244). Inside: a warning triangle 26 (Ionicons 'warning-outline'), stroke 1.8 #A63A0A, centred.
- 16 gap, then title 'Delete your account?' at y316: 22/700 lh1.2 #111111.
- 11 gap, then body at y354: 'This removes your account, likes, closets and saved addresses. You will leave any shared closets. This cannot be undone.' 15/400 lh1.4 #4A4A50 (3 lines, h63).
- 11 gap, then a row at y428: lock icon 15x15 (stroke 1.8 #6B6B72) at x44, gap 9, then at x68 the note 'To keep your account safe, we will ask you to sign in again first.' 13/400 lh1.4 #6B6B72, width 278 (2 lines).
- 19 gap, then the Delete button at y484: 302x54, radius 12, fill #A63A0A, label 'Delete my account' 16/600 #FFFFFF. FLOW → S-01 Welcome.
- 14 gap, then the Keep button at y552: 302x52, radius 12, fill #FFFFFF, 1px inner border #C7C7CC, label 'Keep my account' 16/600 #111111. FLOW → back.

Behaviour to build, following architecture.md:361-367:
1. Enter leaving.
2. Re-authenticate: password for email accounts via reauthenticateWithPassword (firebase.ts:122); Google via reauthenticateWithGoogleIdToken (firebase.ts:126).
3. accountDelete.
4. Stop the flusher and the client.
5. Delete the per-uid database file and key.
6. auth().signOut(), then start a fresh guest.
7. router.replace('/welcome').

While deleting, the Delete button is busy and the scrim does not dismiss. On a `sign_in_stale` error, ask for re-auth again. Never auto-retry (operationPolicies.ts:44-45). Show offline and rate-limit errors in the dialog.

Only customers see the entry (ProfileScreen.tsx:172).

Strings: deleteAccount.title, deleteAccount.body, deleteAccount.reauthNote, deleteAccount.confirm, deleteAccount.keep.

### Core API
- Delete the signed-in account — yes — Mutation.accountDelete: Boolean! (schema.graphql:266). Resolver at shazlo/auth/graphql.py:113-119: needs a sign-in no older than FIREBASE_MAX_SIGN_IN_AGE_SECONDS (300 s per architecture.md:88), otherwise ApplicationError code 'sign_in_stale' (shazlo/auth/session.py:170-174). Limited to 5 a day per uid (ACCOUNT_DELETE_PER_UID). Revokes all tokens at once; a repeat call fails with account_deleted.
- Re-authentication before deletion — partly — Client side only: reauthenticateWithPassword and reauthenticateWithGoogleIdToken (infrastructure/firebase/firebase.ts:122-127; bootstrap.ts:165-166). They are used today only by sign-up (session/signUpActions.ts:240, 295). There is no re-auth UI for deletion.

### Risks
- The 'sign in again' step has no design: a password prompt for email accounts, the Google account picker for Google accounts. It must be designed or improvised.
- accountDelete is not repeatable. After an unknown outcome (a timeout), check whether the identity was revoked (account_deleted) before telling the person it failed. Never retry blindly.
- Copy accuracy: Core anonymises the user row and deletes addresses, devices and social identities (users/services.py:169-190). Swipe rows and closet rows stay attached to the anonymised row, and deleted members are filtered out of closets (closets/selectors.py:33, services.py:94). 'Removes your … likes, closets' is true from the person's point of view, but get legal or product sign-off.
- Guests cannot reach this screen. The question of guests whose anonymous sign-in is over 5 minutes old (B9, architecture.md:88) stays open.
- Per-uid database deletion and the full leaving sequence are not implemented (sessionLifecycle.ts:9-11). This is real session work, not only UI.

## Verifier corrections (78 claims confirmed)

- **S-43** [missed] Behaviour to build follows architecture.md:361-367: 1 enter leaving, 2 re-auth, 3 accountDelete … While deleting, show offline and rate-limit errors in the dialog; on sign_in_stale ask for re-auth again.
  - Corrected: Today's session state machine cannot do this. Once the session is in `leaving`, its only exit is leave_finished, which goes to `unauthenticated`. There is no abort event. So if re-auth is cancelled, or accountDelete fails (offline, rate_limited, sign_in_stale) after step 1, the person is signed out instead of seeing the error in the dialog. The lifecycle also has no deletion entry point: ImmediateLeaveReason leaves out 'deletion', and only switchAccount and leave exist. There is a second hazard. Once accountDelete commits, Core revokes the old token. Any request still in flight gets unauthenticated/revoked: Profile's cache-and-network ProfileSummary, the tab bar's useBagCount, or the flusher. That error runs authRecoveryLink, then onSignedOut, then lifecycle.leave('revoked'), which starts a plain sign-out leave unless a deletion leave is already running. Phase B therefore needs session-domain work: a lifecycle.deleteAccount that re-authenticates while the session is still `customer` (or a new leave-aborted event), then enters leaving('deletion') before it calls accountDelete.
  - Evidence: session/domain/session.ts:72-73 (customer accepts only leave_requested), 121-133 (fromLeaving: leave_finished → unauthenticated, everything else ignored or refused); session/sessionLifecycle.ts:25 (ImmediateLeaveReason = sign_out|revoked|account_deleted), 174-189 (leave, guarded at 175-176); infrastructure/graphql/links.ts:77-79; application/bootstrap.ts:88-90; shazlo/auth/services.py:100 revoke_tokens_issued_before_now
- **S-43** [wrong] coreApi: Resolver at shazlo/auth/graphql.py:113-119 needs a sign-in no older than FIREBASE_MAX_SIGN_IN_AGE_SECONDS … A repeat call fails with account_deleted. (appFiles list shazlo/users/services.py)
  - Corrected: The resolver (graphql.py:112-119) only enforces the rate limit and then calls delete_account. The recency check and the deletion itself are in shazlo/auth/services.py:85-101 (require_recent_sign_in at :92), and that file should be in appFiles; users/services.py only holds user_anonymise. A repeat call with the same pre-deletion token gets unauthenticated `revoked`, because the revocation floor applies first. `account_deleted` comes only with a token issued after the deletion (or from the row check). So after an unknown outcome the app should read either `revoked` or `account_deleted` as 'deleted', not just account_deleted. The operationPolicies.ts:44 comment has the same inaccuracy.
  - Evidence: shazlo/auth/graphql.py:112-119; shazlo/auth/services.py:85-101 (:92 require_recent_sign_in, :96 account_deleted, :100 revoke_tokens_issued_before_now); shazlo/auth/session.py:88-89 (InvalidToken('revoked') when issued_at < floor), :126-127 (account_deleted on DB load)
- **S-43** [wrong] Per-uid database deletion and the full leaving sequence are not implemented (sessionLifecycle.ts:9-11). Step 5: delete the per-uid database file and key.
  - Corrected: Only partly true. The helper already exists: destroyUserDb(platform, uidHash) deletes the database file and its secret. Today only the diagnostics spikes use it. The missing piece is calling it from the lifecycle (the per-uid database is opened at bootstrap.ts:136), not writing the deletion code.
  - Evidence: app-expo/src/infrastructure/storage/userDb.ts:167-170; features/diagnostics/spikes.ts:106,192; application/bootstrap.ts:136
- **S-43** [unsupported] Risk: Guests cannot reach this screen.
  - Corrected: Only the Profile link is limited to customers. The route /settings/delete-account has no account gate and opens for a guest by URL or deep link, as the route test shows. Once built, gate it (RequireAccount or a status check). Otherwise a guest can open the dialog and start a deletion. routes.test.tsx:61 also expects the header 'Delete account' at this URL, so it will fail when the placeholder becomes a dialog.
  - Evidence: ProfileScreen.tsx:172 (link only when isCustomer); app/settings/delete-account.tsx:1-3 (no gate); src/test/routes.test.tsx:61 ['/settings/delete-account','Delete account'] rendered without a customer session
- **S-40** [wrong] Change 5 alreadyInApp 'no': Sign out → S-01 Welcome; the app stays on Profile (same claim for S-43: Delete → S-01).
  - Corrected: Change 5 is 'Launch page kept as today's (S-01)'. It is about the S-01 screen, and that destination already exists in app-expo at /welcome. Sign out → Welcome and Delete → Welcome are FLOW differences from the screens' Notes, not change 5. They belong under otherDifferences, where 'Sign out destination' is already listed. Change 5 should be marked n/a for S-40 and S-43.
  - Evidence: Penpot 'S-40 · Notes' FLOW: 'Sign out → S-01 Welcome'; 'S-43 · Notes' FLOW: 'Delete my account → S-01 Welcome'; app-expo/src/app/(onboarding)/welcome.tsx:1-10 (WelcomeScreen route exists)
- **S-40** [missed] Build for the sign-out flow: router.replace('/welcome') after signOut(); make sure Welcome's buttons work for the fresh guest.
  - Corrected: Welcome's 'Start' goes to /how-it-works, the onboarding lesson (change 7 makes it the four-swipe lesson). Both exits set onboardingDone again and router.replace('/'). A person who signs out and taps Start therefore goes through the lesson again. Decide whether that is intended, or whether sign-out should land on Welcome with Start going straight to Discover.
  - Evidence: app/(onboarding)/welcome.tsx:9 (onStart → push('/how-it-works')); application/onboarding.ts:14-27
- **S-40** [unsupported] coreApi Sign out: Firebase-only (lifecycle.leave('sign_out')). No Core call.
  - Corrected: leave('sign_out') first sends the queued swipes to Core with the person's token (up to BEFORE_LEAVE_TIMEOUT_MS, 3 s). It then calls start(), which boots a fresh guest (anonymous sign-in plus startSession). actions.signOut() resolves only after that. A router.replace('/welcome') placed after it waits that long, so a busy state on the button is needed (it exists: busy={signingOut}).
  - Evidence: session/sessionLifecycle.ts:28 (BEFORE_LEAVE_TIMEOUT_MS = 3_000), :178 (sendBeforeLeaving for sign_out), :188 (await start()); accountActions.ts:53
- **S-40** [wrong] Version: 'the footer gap is 6 plus a 40-high touch area'.
  - Corrected: The Delete link's touch area is 44 high: MIN_TOUCH_TARGET_DP (48) - 4.
  - Evidence: ProfileScreen.tsx:215 textLink minHeight MIN_TOUCH_TARGET_DP - 4; ui/tokens/spacing.ts:12 MIN_TOUCH_TARGET_DP = 48
- **S-40** [wrong] Appearance choice: store it in local prefs (not personal data, so it fits architecture section 9).
  - Corrected: Device prefs are covered by architecture section 7 (Local storage), not 9. Its table already allows 'UI preferences' in the MMKV prefs instance. prefs.ts is a typed allow-list, so the change needs a new PREF_KEYS entry (for example ui.appearance), a widened StringPref union, and an update to prefs.test.ts, which guards the allowed keys.
  - Evidence: docs/architecture.md:228 (## 7. Local storage), :235 (Preferences row: 'UI preferences. No personal data (CI test: an allow-list of prefs keys)'); infrastructure/storage/prefs.ts:13-34
- **S-42** [wrong] Risk: changing the shared 'paragraph' or 'subheading' variants would also change Help and other screens, so add About-specific variants or overrides.
  - Corrected: The typography variants lead, paragraph and subheading are used only by AboutScreen. HelpScreen uses only PageHeader, and ProductDetailsBody has its own local 'paragraph' style. The variants can be changed in place (paragraph 16/lh1.45, subheading 700) without affecting other screens.
  - Evidence: grep over src: variant="lead"/"paragraph"/"subheading" appear only at AboutScreen.tsx:47,48,51,54; ProductDetailsBody.tsx:79 is a local StyleSheet entry, not the typography variant
- **S-40** [missed] Risk: showing the full name needs a lastName in Core's Me.
  - Corrected: Adding Me.lastName is not enough. Sign-up never collects a last name: CompleteSignUpInput has only firstName, and the app's Finish sign-up form sends firstName only. Core's Django User has a last_name column (cleared on anonymise), but nothing sets it through GraphQL. 'Riya Shah' and 'RS' need a CompleteSignUpInput change (or a profile-update mutation) plus an app form change, as well as the Me field.
  - Evidence: shazlo-server/schema.graphql:186-192 (CompleteSignUpInput: termsVersion, privacyVersion, firstName, birthYear, gender), :254-261 (Me has firstName only); session/api/completeSignUp.ts:20 (input { firstName, termsVersion, privacyVersion }); shazlo/users/services.py:178 user.last_name = ''
- **S-41 / S-43** [missed] Reuse existing pieces (PageHeader, the Address chips, Modal and sheet patterns) for the Send and Delete buttons and the dialog.
  - Corrected: The Button primitive has no destructive variant. Its variants are primary, secondary, accent, gold and outlineLight. size='large' gives 54 high but radius 14, while the design's Send feedback and Delete my account buttons are 54 high with radius 12, and Delete is filled #A63A0A. S-43 needs a danger variant, and both screens need the 54 size with radius 12. Every existing Modal is a bottom sheet with a slide animation, so a centred fade dialog is new UI.
  - Evidence: ui/primitives/Button.tsx:36-69 (LOOK table), :90-92 (large → LARGE_HEIGHT 54, radii.lg); ui/tokens/radii.ts lg: 14; Penpot S-43 'Delete my account → S-01' 302x54 r12 #a63a0a, S-41 'Send feedback → back' 350x54 r12 #143a5e; closets/components/*Sheet.tsx and ui/patterns/ShareSheet.tsx:94 all use animationType='slide'
- **S-40 (dark, shared tab bar)** [missed] Dark mode: tab bar #17120E, S tile #241D19, badge ring #17120E; following the phone needs 'automatic' plus a themed colour hook.
  - Corrected: These are hidden dependencies shared by every tab screen. (1) The Discover S tile is drawn from two PNG files, so the dark tile #241D19 needs new image assets or a tile drawn in code; a colour token will not change it. (2) The tab bar style and the badge style are static StyleSheet and screenOptions values. (3) Per Expo's colour-themes guidance, userInterfaceStyle 'automatic' takes effect on Android only when expo-system-ui is installed, and it is not in package.json. (4) No <StatusBar> is rendered anywhere in src, so status-bar icons will not flip to light on #0E0B09. expo-status-bar is installed but unused.
  - Evidence: app/(tabs)/_layout.tsx:15-16 (tab-discover*.png), :30-32, :48-55, :91-103; package.json (expo-status-bar ~58.0.5 present, no expo-system-ui); grep 'StatusBar' in src → no matches
- **S-40** [missed] Tab bar spec: 390x72 at y772; no otherDifference listed for it.
  - Corrected: The app's tab bar is 74 high (plus the bottom inset) with paddingBottom 14. The design's is 72, with 52x48 targets at y778, 6 below the line and 18 above the bottom edge. This is a minor difference shared by all tab screens.
  - Evidence: app/(tabs)/_layout.tsx:19-20 (TAB_BAR_HEIGHT 74, TAB_BAR_BOTTOM_PADDING 14); Penpot S-40 'Tab bar' 390x72 at y772, children 'Discover → S-10' … 'Bag → S-28' 52x48 at y778
- **S-41** [unsupported] Interim option: hide the row behind a flag, as the coins UI is, until Core ships feedbackSubmit.
  - Corrected: app-expo has no feature-flag mechanism yet. The coins flag is a decision, not existing code. Whichever change comes first has to build the flag infrastructure, and the other reuses it. Another interim option: the old app's Google Form link already exists, so it could be reused as well as the mailto.
  - Evidence: grep -i 'feature flag|featureFlags|flags.' over app-expo/src → no matches; app/src/screens/ProfileScreen.jsx:156-162 (Google Form URL)
- **S-43** [missed] Status not-built; delete account is treated like any other Phase B screen.
  - Corrected: In-app account deletion is MVP scope because Google Play requires it, and ADR 0007 put the delete screen in P1. S-43 is therefore release-blocking, not optional. ADR 0007 also says that Terms and Privacy 'must have one single source', which bears on the 'Terms and privacy' row decision on S-40.
  - Evidence: docs/architecture.md:41 ('account deletion (Google Play requires in-app deletion…)'); docs/adr/0007-mvp-scope-follows-final-designs.md:70-71, 82-84
