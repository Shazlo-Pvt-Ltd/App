# kit

## Group findings

I read all three kit boards on page '00 · Cover & Kit' live from Penpot, after the plugin tab woke from a long suspension, and checked them against page 01 usage counts and page 02 colours. Overall the kit matches the light tokens app-expo already has; the gaps are in components, a few colour values and the type scale.

1. Colour tokens. Most light colours already match colors.ts: navy, amber, gold, ink, grey #6B6B72, surface #F5F5F7, tint #E7EFF6 (closetPill), red #C2413B, white and the lilac wash. Values to fix:
   - danger #A33A06 should be #A63A0A.
   - brandSoft #EEF2F6 should be #E7EFF6.
   - borderControl #AEAEB2 should be #C7C7CC.
   - soldOut #E8605A should be #C2413B.
   - Shipped pill should be #E8F1FA with #2F6EA5 text (shippedText is #2B5E80 today).
   - Merge the near-identical greys (border #ECECEF, divider #E6E6EA, tabBorder #EFEFF2, #E5E5EA). The screens draw lines in #EFEFF2, control borders in #C7C7CC and chip borders in #D1D1D6.
   - Move the lilac wash, hard-coded in DeckScreen.tsx:220, into a gradient token. JoinGate.tsx:33 uses a grey wash that the design language rules out ("lilac wash only behind the deck").

2. Dark mode (change 4) needs a theme architecture first. colors is a static object read when each module loads in about every StyleSheet.create. Plan:
   - Light and dark palettes with the same semantic keys.
   - A ThemeProvider with useColors() and makeStyles(theme).
   - useColorScheme plus an MMKV pref for Light / Dark / System.
   - The dark palette from KIT-LANG specs: ink #0E0B09, card #1A1512, raised #241D19, line #2E2622, border #4A3F37, paper text #FFFCE3, secondary #B5AA9C, amber #FAB62A for primary actions with #17120E text.
   - Do the token-only sweep in phase A so that phase C becomes swapping values.

3. Type. The design scale is Title 30/700, Heading 19/600, Body 15/400 and Caption 13/400, all Inter. The systematic gaps:
   - body is 14 (should be 15).
   - Buttons are 15/600 (should be 16/600).
   - Field label 13/600 should be 14/600, and field text 14 should be 15.
   - There is no heading token (19/600 is hard-coded in the sheets).
   - title is 24/600 (should be 24/700).
   - headline and gateTitle no longer match the screens: 28/700 and 26/700, both letter-spacing -0.4.
   - About 27 feature files bypass Text and set fontFamily and fontSize on NativeText, so token changes will not reach them. Plan a sweep.
   - Fonts: Inter 400–800 are loaded already (@expo-google-fonts/inter). Roboto Mono 13/400 and 12/400 is the design's mono for order numbers and the version line; the app uses the system 'monospace'. Add @expo-google-fonts/roboto-mono only if exact fidelity matters. Bodoni Moda and Ovo are file chrome, not app fonts.

4. Icons. The kit is a custom 39-glyph line set (24 grid, 1.6 stroke, #111111).
   - 33 of 39 map to Ionicons glyphs the app already uses.
   - Gaps: hand (tap), pinch, chat, wifiOff, a two-line filter, plus pencil, send and trash shapes that differ slightly.
   - Recommended: add ui/primitives/Icon.tsx keyed by the kit's names. Map to Ionicons by default, and to MaterialCommunityIcons for gesture-tap, arrow-expand and message-text-outline, and Feather for wifi-off. A later switch to custom SVGs (which needs react-native-svg and a new dev build) then touches one file.
   - Active tab icons should be filled navy #143A5E, not #111111.

5. Missing shared components to add to ui/:
   - Button variants: destructive (#A63A0A) and blocked (#E5E5EA with #4A4A50 text).
   - A shared Chip with default, selected-with-tick and solid kinds.
   - A shared Pill for order status and roles.
   - A Radio primitive.
   - CoinsPill, behind a flag.
   - FilterBar.
   - AvatarStack.
   - A light SizeChip for the bag.
   Today several of these exist only inline in features (BagItem move pill, StatusPill, NewClosetSheet and AddressEdit chips, the AddressPick radio, the ClosetDetail avatars) with drifted values.

6. Top bar and tab bar specs are in KIT-COMP specs.
   - Top bar: row 1 is the logo, WOMEN/MEN, the coins pill and profile. Row 2 is the filter row at y 64. en.json labels need WOMEN and MEN instead of WOMAN and MAN.
   - Tab bar: 72 high, five slots 74 apart, and the bag badge spec matches the app's.

7. Core:
   - Product.rating { average, count } exists (schema.graphql:398, :456), so the card's rating row (change 3) is buildable now.
   - Product.sizeChart exists for the Size guide link.
   - There is no coins API.
   - ClosetMember has firstName only, so the design's two-letter initials are not possible.

8. Assets: the gold logo matches assets/design/logo.png. The coin artwork must be exported from Penpot: the shape 'Coins', id b52a743b-8e21-8095-8009-1935b05ae8dc, with export_shape mode 'fill'.

9. Where kit samples and screens disagree, follow the screen being built: primary buttons are 52 in the kit and 54 on 16 screens; the gold button is r12/52/16 in the kit and r14/54/17 on S-01. The kit's 46 field conflicts with the app's 48dp touch-target rule; keep a 48 hit area with a 46 visual.

10. Environment note: the Penpot plugin tab was suspended by the browser for about 6 minutes. The Browser pane's Penpot tab is logged out, so the plugin runs in another tab that must stay focused for other agents to read the design.

## KIT-LANG · Design language (page 00 · Cover & Kit) — needs-changes

**Route:** -

**Files:** app-expo/src/ui/tokens/colors.ts, app-expo/src/ui/tokens/typography.ts, app-expo/src/ui/tokens/radii.ts, app-expo/src/ui/tokens/spacing.ts, app-expo/src/features/feed/screens/DeckScreen.tsx, app-expo/src/ui/patterns/JoinGate.tsx

### Changes
- **Change 4** (in app: no). Evidence: The board's 'Dark mode · G-12 · 3 Ink and paper (change 4)' row lists Ink #0E0B09 (screens), Card #1A1512 (cards and sheets), Paper #FFFCE3 (text) and Amber #FAB62A (buttons, active tab). app-expo/src/ui/tokens/colors.ts is one static light palette ('as const'), and every StyleSheet.create imports it when the module loads. The app has no theme, no useColorScheme and no Appearance code.
  - Build: Phase C: split colors into light and dark palettes that share the same semantic keys. Add a ThemeProvider with useColors() and a makeStyles(theme) helper. Follow the phone through useColorScheme, with a Light / Dark / System choice in Profile kept in MMKV prefs. Fill the dark palette from page 02. The colours used there most are: screen #0E0B09; card and sheet #1A1512; raised #241D19; lines #2E2622; borders #4A3F37; ink on amber or paper #17120E; text #FFFCE3; secondary text #B5AA9C; tertiary #D9CFC2 and #9A8E80; rust #FFB08A; red #FF9A94; shipped blue #9CC3E6. Amber #FAB62A replaces navy for buttons and the active tab.

### Other differences
- [minor] Rust (delete and errors) — design: #A63A0A — app: colors.danger #A33A06
- [minor] Line (borders and dividers) — design: #E5E5EA on the board. The screens actually draw dividers in #EFEFF2 (55 uses), control borders in #C7C7CC (54) and chip borders in #D1D1D6 (34). #E5E5EA appears only as the blocked button fill. — app: border #ECECEF, divider #E6E6EA, tabBorder #EFEFF2, sizeSoldOutBorder #E5E5EA, blockedFill #E5E5EA (five near-identical greys)
- [minor] Tint (selected chips, Move to closet, Default/Owner/Delivered pills) — design: #E7EFF6 — app: closetPill #E7EFF6 matches, but brandSoft #EEF2F6 (used for the Default pill and the Shipped/Delivered pills) differs
- [minor] Red (sold-out size, change 8) — design: #C2413B for the text, the ring and the SOLD OUT badge — app: soldOutText #C2413B matches; soldOut #E8605A (ring and badge) differs
- [minor] Input and checkbox border — design: #C7C7CC (fields 1px; checkbox and radio 1.5px) — app: borderControl #AEAEB2 (buttons already use borderButton #C7C7CC)
- [minor] Grey naming — design: #6B6B72 is called 'Secondary text'; the screens also use #4A4A50 (55 uses) for body copy — app: textTertiary #6B6B72, textSecondary #4A4A50. Same values, different names.
- [minor] Surface naming — design: Surface #F5F5F7 is the background of Liked, Bag and Stores. #F2F2F4 is used for status pills and the members row (not on the board). — app: surfaceSoft #F5F5F7 (documented as the Still need help card), surface #F2F2F4
- [minor] Lilac wash is not a token — design: Lilac wash gradient (top to bottom): #5F5770 at 0, #9C94AC at 0.130, #D8D3E0 at 0.284, #F4F2F7 at 0.427, #FFFFFF at 0.569. The note says it only sits behind the deck; every other screen is white or the light grey surface. — app: The same stops are hard-coded in DeckScreen.tsx:220 (0/110/240/360/480 of 844, which matches). JoinGate.tsx:33 paints a different grey wash (#8E949C, #C9CDD2, #EEF0F2, white) that the design language rules out.
- [major] Type scale — design: Inter. Title 30/700, Heading 19/600, Body 15/400, Caption 13/400 (the board leaves line heights at Penpot's 1.2 default). On the screens, tab titles use 30/700 with letter-spacing -0.4. — app: display 30/700 (lh36, ls -0.6) for Title. No 19/600 token: the sheets hard-code fontSize 19 semibold. body is 14/400 (lh19, 27 uses); 15/400 exists as bodyLarge and paragraph. caption 13/400 matches.
- [major] Other type sizes used on the screens — design: 28/700 ls -0.4 (Sign in, closet title, Review your order, Your orders); 26/700 ls -0.4 (Check your inbox, Mystery coins, You have seen it all, Addresses); 24/700 ls -0.4 (Create your account; lesson titles 24/700 lh 1.15 ls -0.5); 22/700 ls -0.4 (About us, Feedback); 18/600 (sheet section titles, product name); buttons 16/600; welcome and lesson buttons 17/600 and 16/600; field label 14/600; field text 15/400; status pills 13/600; mono 13/400 Roboto Mono for order numbers and 12/400 for the version line — app: headline 28/700 ls -0.5 (used for Check your inbox, now 26/700); gateTitle 26/800; title 24/600 ls -0.3 (20 uses; the design uses 700); pageTitle 22/700 matches; cardTitle 18/700; button 15/600; label 13/600; TextField 14; StatusPill 12/600. Mono uses the system 'monospace' at 11 to 12.
- [minor] Radii — design: 4 checkbox; 8 bag size chips; 10 fields; 12 buttons, rows, bag photo; 14 welcome and lesson 54h buttons; 16 bag card; 18 Liked grid photos; 22 swipe card; 24 bottom sheets; 5 S tile; 2 photo segments; pills = height/2 — app: radii sm 4, md 12, lg 14, xl 22, pill 999. Fields use 12 (design 10), BagItem card 18 (design 16), bag thumb 14 (design 12), sheets 20 (design 24). No 8, 10, 16, 18 or 24 tokens.
- [minor] Spacing — design: The kit defines no spacing scale. Sample gaps are 5, 6 and 8; paddings 9, 10, 14 and 16. — app: spacing 4/8/12/16/24/32. No conflict; the odd values (5, 6, 9, 14) are hard-coded in features.

### Specs

COLOUR (light, 'the app today'), as design name: hex (use) -> app token:
Navy #143A5E (buttons, active tab, links) -> brand, matches
Amber #FAB62A (logo, coins, bag count) -> accent, matches
Gold #F6C752 (Start swiping on Welcome; also the coin count text) -> goldSolid, matches
Lilac wash gradient (behind the deck only) -> hard-coded in DeckScreen, matches
Ink #111111 (text) -> textPrimary, matches
Grey #6B6B72 (secondary text) -> textTertiary, same value
Surface #F5F5F7 (Liked, Bag, Stores backgrounds) -> surfaceSoft, same value
Line #E5E5EA (borders, dividers) -> no single token (see differences)
Tint #E7EFF6 (selected chips, Move to closet) -> closetPill matches; brandSoft #EEF2F6 differs
Rust #A63A0A (delete, errors) -> danger #A33A06 differs
Red #C2413B (sold-out size) -> soldOutText matches; soldOut #E8605A differs
White #FFFFFF (screens, cards) -> background, matches
Other kit colours not on the board: control border #C7C7CC; chip border #D1D1D6; status #F2F2F4; Shipped pill #E8F1FA with #2F6EA5 text; card placeholder #EDEDF0 (matches cardPlaceholder); tab line #EFEFF2 (matches); filter pills #FFFFFF at 86%; filter divider #111111 at 20%; sold-out cover #F5F5F7 at 70%; size text #8A8A90 (matches placeholder); coin halo #FFF4CC (matches viewerSoft); coin #C98A12 / #7A451E.
DARK ('Ink and paper', change 4): Ink #0E0B09 screens, Card #1A1512 cards and sheets, Paper #FFFCE3 text, Amber #FAB62A buttons and active tab. Most-used colours on page 02 besides these: #241D19, #2E2622, #4A3F37, #17120E (text on amber), #3A302A, #B5AA9C, #D9CFC2, #9A8E80, #6E6253, #FFB08A, #FF9A94, #9CC3E6, #E8875A. Photo overlays stay white.
TYPE: Inter everywhere in the app. Roboto Mono 13/400 (order numbers on S-34, S-35, S-36) and 12/400 (the 'Shazlo 4.0.0' line on S-40 and S-43). Bodoni Moda 22–40/600 and Ovo 16/400 appear only in the file's row titles and board headings: they are not app fonts. Scale: Title 30/700, Heading 19/600, Body 15/400, Caption 13/400.
RULES from the board: one navy button per screen for the main action, outlined buttons for the rest; the lilac wash only sits behind the deck; photos are never dimmed on cards, and a dark fade under the text keeps it readable (fade #000 at 0 / 0.5 at 45% / 0.84 at 100%, which the app already has).

### Core API

### Risks
- Changing body from 14 to 15 and the button label from 15 to 16 reflows almost every screen. About 27 feature files bypass Text and set fontFamily and fontSize on NativeText directly, so a token change alone will not reach them. Plan a sweep, and expect layout and snapshot tests to change.
- The dark mode refactor touches every StyleSheet.create: they read colors when the module loads. Hard-coded hex values in features (e.g. '#111111' shadows, '#EFAE34' glow, the gradients in DeckScreen and JoinGate) must move into tokens first.
- The board says 'THE APP TODAY' (the older app). Where the kit sample and the screens disagree (button height 52 vs 54; gold button r12/52/16 vs r14/54/17 on S-01), follow the screen being built.

## KIT-ICONS · Kit / Icons (page 00 · Cover & Kit) — needs-changes

**Route:** -

**Files:** app-expo/src/app/(tabs)/_layout.tsx, app-expo/src/features/feed/components/DiscoverHeader.tsx, app-expo/src/ui/patterns/ProductCardFront.tsx, app-expo/src/features/account/screens/HowItWorksScreen.tsx, app-expo/src/features/feed/components/OfflineBanner.tsx, app-expo/src/features/orders/components/StatusPill.tsx, app-expo/src/ui/patterns/ShareSheet.tsx

### Changes
- **Change 3** (in app: no). Evidence: Kit 'star' glyph. On the card it is the 'Golden star': 14px, filled #FAB62A. ProductCardFront.tsx has no rating line (its comment: 'Left out on purpose ... its rating line').
  - Build: Ionicons 'star' at size 14, colour colors.accent, between the rating and the '|' separator.
- **Change 7** (in app: partly). Evidence: Kit 'hand' (pointing finger, tap) and 'pinch' (two diagonal arrows to the top-left and bottom-right corners) are lesson glyphs. HowItWorksScreen.tsx:22-23 uses Ionicons 'hand-left-outline' (open palm) and 'expand-outline' (four corners).
  - Build: For the four-swipe lesson (S-02 to S-05), use MaterialCommunityIcons 'gesture-tap' or 'hand-pointing-up' (or FontAwesome 'hand-pointer-o') for hand, and MaterialCommunityIcons 'arrow-expand' for pinch. For an exact match, use custom SVGs exported from the kit.

### Other differences
- [minor] Icon style — design: A custom line set on a 24 grid with a 1.6 stroke, #111111, sharp geometric shapes (Lucide/Feather-like). In-component variants use 1.8 to 2.2 strokes (Stores tab 1.8, active Stores 2.2, pill icons 13 to 15px at 1.8 to 2). — app: Ionicons only (outline ≈ 1.5 stroke at 24), used directly in each file. There is no Icon primitive, so the glyph and size choices are scattered.
- [minor] Active tab icons — design: Active = filled navy #143A5E (heart, bookmark, bag filled); active Stores = search at stroke 2.2 navy. Inactive = #111111 outline. — app: The focused tab uses the filled Ionicons glyph in textPrimary #111111, not navy (app/(tabs)/_layout.tsx:26).
- [minor] Glyphs whose shape differs — design: pencil = a bare pencil; send = a Feather-style paper plane; trash = a bin with two inner lines; chat = a square bubble with two text lines; wifiOff = a wifi with a slash; filter = two slider lines — app: create-outline (pencil on a square), paper-plane-outline, trash-outline (no inner lines). Chat is not used. OfflineBanner uses cloud-offline-outline. There is no filter icon.

### Specs

All 39 kit icons are 24x24, stroke #111111 1.6, no fill. Each entry: what it depicts, then the closest @expo/vector-icons glyph. '(in app)' means app-expo already uses that glyph.
1 bookmark: bookmark. Ionicons bookmark-outline / bookmark when active (in app); Feather bookmark.
2 heart: heart. Ionicons heart-outline / heart (in app).
3 bag: tote with an arched handle. Ionicons bag-outline / bag (in app). Feather shopping-bag differs.
4 x: close. Ionicons close (in app).
5 plus: add. Ionicons add (in app).
6 back: chevron left. Ionicons chevron-back (in app).
7 chevR: chevron right. Ionicons chevron-forward (in app).
8 arrowR: Ionicons arrow-forward; Feather arrow-right.
9 arrowL: Ionicons arrow-back.
10 arrowU: Ionicons arrow-up (in app).
11 arrowD: Ionicons arrow-down.
12 filter: two horizontal slider lines broken by gaps. The top bar's filter variant is 18px, stroke 1.8, two lines with round knobs. Closest: Ionicons options-outline (three sliders); MaterialCommunityIcons tune-variant. Exact: custom SVG.
13 star: Ionicons star (filled, #FAB62A, for the golden star) / star-outline.
14 share: curved forward arrow. Ionicons arrow-redo (filled, as drawn on the card, in app) / arrow-redo-outline.
15 check: Ionicons checkmark (in app).
16 hand: pointing index finger (tap). No Ionicons match. MaterialCommunityIcons gesture-tap or hand-pointing-up; FontAwesome hand-pointer-o; or custom SVG.
17 pinch: arrows out to the top-left and bottom-right corners. MaterialCommunityIcons arrow-expand (closest); Feather maximize-2 (mirrored); Ionicons expand-outline is used today.
18 mail: Ionicons mail-outline (in app).
19 refresh: clockwise arc arrow. Ionicons refresh (in app); Feather rotate-cw.
20 send: paper plane. Feather send (exact); Ionicons paper-plane-outline (in app, different shape).
21 pencil: Feather edit-2 (exact); Ionicons pencil-outline. The app uses create-outline.
22 trash: bin with two inner lines. Feather trash-2 (exact); Ionicons trash-outline (in app).
23 pin: map pin. Ionicons location-outline (in app); Feather map-pin.
24 clock: Ionicons time-outline (in app).
25 box: isometric cube. Ionicons cube-outline (in app).
26 eye: Ionicons eye-outline (in app).
27 wifiOff: wifi with a slash. Feather wifi-off or MaterialCommunityIcons wifi-off. Ionicons has no wifi-off; the app uses cloud-offline-outline.
28 signout: bracket with an arrow pointing out to the right. Ionicons log-out-outline (in app).
29 doc: page with lines. Ionicons document-text-outline (in app).
30 help: question mark in a circle. Ionicons help-circle-outline (in app).
31 chat: square speech bubble with two text lines. MaterialCommunityIcons message-text-outline (closest); Ionicons chatbox-ellipses-outline (dots, not lines).
32 info: Ionicons information-circle-outline (in app).
33 warn: triangle with '!'. Ionicons warning-outline (in app).
34 lock: Ionicons lock-closed-outline (in app).
35 image: Ionicons image-outline (in app).
36 more: three dots. Ionicons ellipsis-horizontal (in app).
37 search: Ionicons search-outline / search when active (in app).
38 profile: circle head with a rounded body. Ionicons person-outline (in app); 28px, stroke 1.5 in the top bar.
39 insta: square with a circle and a dot. Ionicons logo-instagram (in app, ShareSheet); Feather instagram.
Sizes in use in the kit: tab icons 26; top-bar profile 28; card share 26 (filled) and details 28; Remove x 20 (stroke 1.8); filter 18; pill icons 13 to 15 (stroke 1.8 to 2); chip tick 14 (stroke 2); checkbox tick 14 (stroke 3, white).

### Core API

### Risks
- react-native-svg is not a dependency. If custom kit SVGs are chosen for fidelity (hand, pinch, filter, chat), adding it needs 'npx expo install react-native-svg' and a new development build.
- Mixing families (Ionicons + MaterialCommunityIcons + Feather) changes the stroke weight between glyphs. Feather is 2px, heavier than the kit's 1.6.

## KIT-COMP · Kit / Components (page 00 · Cover & Kit) — partly-built

**Route:** -

**Files:** app-expo/src/ui/primitives/Button.tsx, app-expo/src/ui/primitives/TextField.tsx, app-expo/src/ui/primitives/Checkbox.tsx, app-expo/src/ui/patterns/ProductCardFront.tsx, app-expo/src/ui/patterns/productDisplay.ts, app-expo/src/features/feed/components/DiscoverHeader.tsx, app-expo/src/app/(tabs)/_layout.tsx, app-expo/src/features/cart/components/BagItem.tsx, app-expo/src/features/orders/components/StatusPill.tsx, app-expo/src/features/closets/screens/ClosetDetailScreen.tsx, app-expo/src/features/closets/screens/ClosetsScreen.tsx, app-expo/src/features/closets/components/NewClosetSheet.tsx, app-expo/src/features/addresses/screens/AddressEditScreen.tsx, app-expo/src/features/addresses/screens/AddressPickScreen.tsx, app-expo/src/features/cart/screens/CartScreen.tsx, app-expo/src/lib/i18n/en.json

### Changes
- **Change 1** (in app: no). Evidence: Kit 'Mystery coins → S-15' pill in the top bar. DiscoverHeader.tsx says 'The design's coins counter is left out on purpose.' Core has no coins API.
  - Build: A CoinsPill behind a feature flag. Board 63x32, radius 16, fill #143A5E. Coin image 32x24 at (3,4). Count text 15/700 #F6C752 at left 41, vertically centred. Taps open S-15. It sits 6px left of the profile button. The coin artwork is a bitmap: export the Penpot shape 'Coins' (id b52a743b-8e21-8095-8009-1935b05ae8dc) with export_shape mode 'fill' into assets/design.
- **Change 2** (in app: partly). Evidence: Kit 'Top bar on the lilac wash'. The logo, the WOMEN/MEN switch (13/600, letter-spacing 2, 2px #FAB62A underline, unselected at 0.62 opacity) and the profile icon match DiscoverHeader.tsx. The coins pill and the filters row are missing; DeckScreen.tsx:246 says the filter row was left out until filters are built. Labels: design 'WOMEN'/'MEN', en.json discover.woman/man = 'WOMAN'/'MAN'.
  - Build: Add the coins pill (flagged) and the second row (FilterBar). Change the en.json labels to WOMEN and MEN.
- **Change 3** (in app: partly). Evidence: Kit 'Card bottom (change 3)'. ProductCardFront.tsx already has the MRP (13/400, white at 0.7, line-through), '% off' (13/700 #FAB62A), the price (30/600, line-height 1, letter-spacing -0.8), size chips and the fade. It lacks the rating row and the Size guide link, and it shows a brand line that the design card does not have.
  - Build: Add a rating row above the MRP row, right-aligned with 5px gaps: '4.6' 13/600 white; golden star 14 #FAB62A; '|' 13/400 white at 0.55; '4k reviews' 13/500 white. Hide it when Product.rating is null. Add 'Size guide' (13/600 white, underlined) at the right end of the sizes row, linking to S-13. Remove the brand line to match the design, or confirm with the card group.
- **Change 8** (in app: partly). Evidence: Kit 'Bag piece, size sold out (change 8)'. BagItem.tsx draws a 1.5px #E8605A ring, a #E8605A badge (radius 6, 11/700) at the bottom of the thumbnail, the thumbnail at 0.55 opacity and 'Size: S' text. It has no in-card size chips.
  - Build: A grey cover #F5F5F7 at 70% over the whole card, a red border 2px #C2413B with radius 16, and a SOLD OUT badge 72x20, radius 10, #C2413B with 10/700 white text (letter-spacing 0.8), centred on the photo. 'Size: S · not available' in 14/600 #C2413B. A row of size chips 38x32, radius 8, white with a 1px #D1D1D6 border, 14/400 #111111, gap 6. The sold-out size is #8A8A90 with a line-through. Tapping another size picks it (S-29).

### Other differences
- [minor] Primary button 'Place order' — design: 220x52, radius 12, #143A5E, label 16/600 white. Screens mostly use 54 high (16 uses). — app: Button primary: 52 high, radius 12, label 15/600 (typography.button)
- [minor] Secondary button 'Keep swiping' — design: White, 1px #C7C7CC border, radius 12, 52 high, 16/600 #111111 — app: Button secondary matches, except the label is 15/600
- [minor] Gold button 'Start swiping' — design: Kit: #F6C752, radius 12, 52 high, 16/600 #111111. S-01 uses 54 high, radius 14, 17/600. — app: Button gold: 56 high, radius 14, 17/600
- [major] Destructive button 'Delete my account' — design: #A63A0A, radius 12, 52 high, label 16/600 white — app: Missing. Button has no destructive variant, and DeleteAccountScreen is a PendingScreen.
- [minor] Blocked button 'Pick a size for 1 item' — design: 240x52, radius 12, #E5E5EA fill, label 15/600 #4A4A50 — app: Not a Button variant. The blockedFill token is applied ad hoc in CartScreen.tsx:279 and BagCardScreen.tsx:319.
- [minor] 'Move to closet' pill — design: Hugs its content (140x32 in the kit), radius 16, #E7EFF6, bookmark icon 15 (stroke 1.8, navy), gap 6, label 14/500 #143A5E, centred — app: Inline in BagItem.tsx (move): min 34 high, padding 0 12 0 9, radius 999, label 13/500. Not shared by Liked or the closets.
- [minor] 'New closet' button — design: 118x40, white, 1px #C7C7CC border, radius 12, plus icon 16 (stroke 1.8), gap 6, label 14/600 #111111 — app: ClosetsScreen.tsx newButton: min 40 high, radius 12, #C7C7CC border, gap 4, label 13/600
- [major] Chips (three kinds) — design: All 40 high, radius 20, padding 0 14, gap 6. Selected with tick ('Kurtas'): #E7EFF6 fill, 1.5px #143A5E border, tick 14 (stroke 2, navy), 15/600 navy. Default ('Dresses'): white, 1px #D1D1D6 border, 15/400 #111111. Solid ('Swiping'): #143A5E fill, 15/600 white. — app: No shared Chip. NewClosetSheet chip: 40 high, padding 14, 1px #C7C7CC border, 14/400. AddressEditScreen chip: 40 high, padding 16, #AEAEB2 border, 14/600; selected = navy fill. The tick variant does not exist.
- [minor] Status and role pills — design: 22 high, radius 11, padding 0 9, gap 5, icon 13 (stroke 2), 13/600. Placed: #F2F2F4 with #111111 text, clock icon. Shipped: #E8F1FA with #2F6EA5 text, box icon. Delivered: #E7EFF6 with #143A5E text, check icon. Cancelled: #F2F2F4 with #111111 text, x icon. Owner and Default: #E7EFF6 with #143A5E text, no icon. — app: StatusPill.tsx: padding 3 10 3 8, radius 999, icon 14, 12/600. onTheWay uses #EEF2F6 with #2B5E80; delivered #EEF2F6 with #103C64; cancelled uses textSecondary #4A4A50. The role pills (Owner, Default, viewer) are separate inline styles.
- [major] Text field — design: Label 14/600 #111111, 22px above the field's top. Field 46 high, radius 10, white, 1px #C7C7CC border, text 15/400 #111111 inset 14. Error state: 1.5px #A63A0A border. — app: TextField.tsx: label 13/600 (typography.label), input min 48 high, radius 12, 1px #AEAEB2 border, text 14, padding 14; error border 1px #A33A06
- [minor] Checkbox — design: 22x22, radius 4. On: #143A5E with a white tick 14 (stroke 3). Off: white with a 1.5px #C7C7CC border. — app: Checkbox.tsx: on matches (Ionicons checkmark 16); off is a 1px #AEAEB2 border
- [minor] Radio — design: 20x20 box. On: a 17px ring (stroke 2, #111111) with a 9px #111111 dot. Off: a 17px ring (1.5px #C7C7CC). — app: No primitive. Inline in AddressPickScreen.tsx: 18px. On is a solid 5px #111111 border (no gap); off is 1.5px #AEAEB2.
- [minor] Tab bar — design: 72 high; active icon filled #143A5E — app: 74 high + insets, padding 0 10 14; active icon filled #111111
- [minor] Avatars and members row — design: Row 44 high, radius 12, #F2F2F4. Avatars 26x26, radius 13, all #143A5E, 1.5px #F2F2F4 ring, each 18px further right (overlap 8). Two-letter initials 11/600 white. Text 'You, Priya and Neha' 15/400 #111111. — app: ClosetDetailScreen.tsx members: min 48 high, #F5F5F7, avatars 30 with a 2px ring, overlap 7, the first avatar #103C64, a single initial 12/600, text 14/400
- [major] Filters row (top bar, second row) — design: Present (see specs) — app: Not built. Filters and Stores are P5b; StoresScreen is a PendingScreen.

### Specs

BUTTONS (all centred, row, gap 8): primary #143A5E, radius 12, 52 high (54 on most screens), label 16/600 white. Secondary: white, 1px #C7C7CC, 16/600 #111111. Gold: #F6C752, 16/600 #111111 (S-01: 54 high, radius 14, 17/600). Destructive: #A63A0A, 16/600 white. Blocked: #E5E5EA, 15/600 #4A4A50. Move to closet: 32 high, radius 16, #E7EFF6, bookmark icon 15 (stroke 1.8, #143A5E), gap 6, 14/500 #143A5E. New closet: 40 high, radius 12, white, 1px #C7C7CC, plus icon 16 (stroke 1.8), gap 6, 14/600.
CHIPS: 40 high, radius 20, padding 0 14, gap 6. selected-tick: #E7EFF6 fill, 1.5px #143A5E, tick 14 (stroke 2), 15/600 #143A5E. default: white, 1px #D1D1D6, 15/400 #111111. solid: #143A5E, 15/600 white. STATUS PILLS: 22 high, radius 11, padding 0 9, gap 5, icon 13 (stroke 2), 13/600 (colours listed under differences).
FIELDS: label 14/600 #111111; field 300x46, radius 10, 1px #C7C7CC, text 15/400 at left 14; error border 1.5px #A63A0A. Checkbox 22, radius 4 (on: navy + white tick, stroke 3; off: 1.5px #C7C7CC). Radio 20 (on: ring 2px #111111 + 9px dot; off: ring 1.5px #C7C7CC).
TOP BAR (on the lilac wash; sample 390x108, positions relative to the sample). Row 1: Shazlo logo image 104x30 at (16,19); WOMEN tab hit box 70x36 at (128,16), label 13/600, letter-spacing 2, white, inset 4, with an underline 60x2 #FAB62A 2px under the text; MEN tab 46x36 at (202,16), opacity 0.62 when unselected; Mystery coins pill 63x32, radius 16, #143A5E at (267,19) (coin image 32x24 at (3,4); count 15/700 #F6C752 at x 41); Profile hit box 40x40 at (336,14) with a 28px icon (stroke 1.5), giving 14px right padding. Row 2 at y 64, 32 high, horizontal scroll, gap 8, left 16: a filter button 40x32, radius 16, white at 86% with a sliders icon 18 (stroke 1.8, two lines plus two 3px knobs); a divider 1x20 #111111 at 20%; then pills Brand / Price / Product / Color / Size, each 32 high, radius 16, white at 86%, padding 0 14, 14/500 #111111. Every pill and the filter button open S-16. App DiscoverHeader today: 60 high, padding 10 12 0 16, logo 30 high, switch gap 12, profile 44 hit / 28 icon.
TAB BAR: 390x72, white, a 1px top line #EFEFF2, no labels. Five 52x48 slots at x 21 / 95 / 169 / 243 / 317 (74 apart), y 6. Icons 26 centred at y 17. Order and targets: Discover (S tile 30x30, radius 5: navy tile when active, #111111 tile when not) → S-10; Closets (bookmark, stroke 1.6) → S-22; Stores (search, stroke 1.8) → S-38; Liked (heart, 1.6) → S-20; Bag (bag, 1.6) → S-28. Inactive: #111111 outline. Active: filled #143A5E (Stores: stroke 2.2 #143A5E). Bag badge 18x18, radius 9, #FAB62A with a 1.5px white ring, count 10/600 #143A5E, top-left at (+17, -7) from the icon's top-left.
CARD BOTTOM (change 3), sample card 358 wide, radius 22, #EDEDF0, shadow 0 10 28 #111111 at 12%. Photo segments 3 high, radius 2, at top 10, sides 14, gap 4 (active #111111 at 75%, others at 16%). Share 44 hit at (10,22): filled arrow 26 #111111. Details 44 hit at (304,20): info icon 28 (stroke 1.6). Fade: #000 at 0 / 0.5 at 45% / 0.84 at 100%. Size chips 30 high, radius 15, 1px white at 75%, 12/500 white, min 34 wide, padding 0 10, gap 6; a sold-out chip has opacity 0.45, 12/600 and a line-through. 'Size guide' 13/600 white, underlined, right-aligned on the chips row. Bottom-left: name 17/500 white, line-height 1.25, about 167 wide. Bottom-right column, 180 wide, right-aligned: rating row (4.6 13/600 · golden star 14 #FAB62A · '|' 13/400 at 0.55 · '4k reviews' 13/500; gap 5); MRP row (₹3,999 13/400 at 0.7 with line-through · '25% off' 13/700 #FAB62A; gap 6); price 30/600, line-height 1, letter-spacing -0.8. The full S-10 card is 358x662 with the same text and no brand line.
BAG PIECE, SOLD OUT (change 8): card 366x178, white, radius 16, padding 10. Photo 96x143, radius 12. Text column at x 120: brand 16/600 #111111; name 15/400 #6B6B72; price 17/600 #111111; 'Size: S · not available' 14/600 #C2413B; size chips 38x32, radius 8, 1px #D1D1D6, 14/400, gap 6 (sold-out size #8A8A90 with a line-through); 'Size guide' 14/500 #143A5E, underlined; Move to closet pill 136x32. Remove: 36 hit at the top right with an x icon 20 (stroke 1.8). Overlays: a cover #F5F5F7 at 70% over the whole card; a 2px #C2413B border, radius 16; SOLD OUT badge 72x20, radius 10, #C2413B, 10/700 white, letter-spacing 0.8, centred on the photo.
MEMBERS ROW: 44 high, radius 12, #F2F2F4, padding 12. Avatars 26, navy, 1.5px #F2F2F4 ring, 18 apart, initials 11/600 white. Label 15/400 #111111 at x 98.

### Core API
- Rating and review count on the card (change 3) — yes — shazlo-server/schema.graphql: Product.rating: Rating (line 398); type Rating { average: Float!, count: Int! } (line 456). Not yet queried by the app's card fragments.
- Mystery coins balance for the top bar pill (change 1) — no — No coins type or field in shazlo-server/schema.graphql. Build behind a feature flag (decided).
- Size guide link on the card and the bag piece — yes — shazlo-server/schema.graphql: Product.sizeChart: SizeChart
- Two-letter member initials (RS, PM, NK) — no — shazlo-server/schema.graphql:158 ClosetMember { id, firstName, role }: first name only, so the app can show one initial
- Filter row options (Brand, Price, Product, Color, Size) — partly — shazlo-server/schema.graphql:441 feedFilterOptions(gender) and feed(input: FeedInput!). The filter UI is scheduled for P5b.

### Risks
- Kit samples and screens differ in places: button height 52 in the kit vs 54 on most screens, and the gold button. Decide once per component and record it in the token or variant. Do not mix the two.
- The design's field is 46 visually; the app's rule is a 48dp minimum touch target (spacing.ts MIN_TOUCH_TARGET_DP). Keep a 48 hit area with a 46 visual (hitSlop or a wrapper) if adopting 46.
- The card's brand line exists in the app but not on the design card. Removing it changes what Discover, Liked and the bag show (one shared ProductCardFront), so agree it with the card/Discover group.
- The coin artwork is a bitmap in Penpot. Export it at 2x/3x for Android densities.

## Verifier corrections (68 claims confirmed)

- **KIT-LANG** [missed] Change 4 build: 'Follow the phone through useColorScheme, with a Light / Dark / System choice in Profile kept in MMKV prefs' (the evidence lists only the static palette and the absence of theme code)
  - Corrected: There is a native blocker the mapping does not mention. app.config.ts sets userInterfaceStyle: 'light', so useColorScheme() always reports light and the phone setting is never seen. Phase C has to change it to 'automatic' and add expo-system-ui, which Android needs for userInterfaceStyle and which is not in package.json. This changes native code: runtimeVersion uses the fingerprint policy, so it needs a new build and cannot ship as an OTA update. Nothing in the app sets a StatusBar style either, so the status-bar icons also have to follow the theme.
  - Evidence: app-expo/app.config.ts:77 `userInterfaceStyle: 'light'`; app.config.ts:71 `runtimeVersion: { policy: 'fingerprint' }`; package.json has no expo-system-ui; grep finds no StatusBar component in src (only statusBarTranslucent on Modals).
- **KIT-LANG** [missed] Dark palette: '#17120E ink on amber or paper'; 'Amber #FAB62A replaces navy for buttons and the active tab'; rust #FFB08A for delete and errors
  - Corrected: Page 02 needs more dark roles than the mapping lists:
- The tab bar fill is #17120E with a #2E2622 top line. It is neither the screen colour nor the card colour.
- The Mystery coins pill is #241D19, not navy, so CoinsPill needs a dark value.
- The inactive Discover S tile is #241D19. The app draws this tile from PNG assets, so dark mode needs new images or a tile drawn in code.
- Field-error borders and icons are #E8875A, while error text is #FFB08A. Light mode uses one danger colour for both, so dark mode needs two keys.
- The bag-badge count stays #143A5E (navy) in dark mode.
  - Evidence: Penpot 02 · Dark mode: S-10/S-20 'Tab bar' fill #17120E, 'Tab bar line' #2E2622; S-10 'Mystery coins → S-15' fill #241D19; S tile fill #241D19; S-06 'Field · Password' stroke #E8875A and its text #FFB08A; 'Bag count>Count' #143A5E on S-09…S-14. App: app/(tabs)/_layout.tsx:15-16,31 (tab-discover(-active).png).
- **KIT-COMP** [missed] Change 1 build: 'A CoinsPill behind a feature flag'
  - Corrected: app-expo has no feature-flag mechanism, so one has to be built first (hidden dependency). The obvious place is a build-time flag in app.config.ts extra, validated in lib/env.ts. Without it, the decided 'behind a flag' approach has nothing to hang on.
  - Evidence: app-expo/app.config.ts:159-171 extra = variant, apiUrl, devCorePort, sentryDsn, googleWebClientId, eas; src/lib/env.ts Env has no flags; grep -i 'flag' in src finds only address-default comments.
- **KIT-COMP** [missed] Change 2 'partly': logo, WOMEN/MEN switch and profile icon match DiscoverHeader.tsx; build = add coins pill + FilterBar + rename labels
  - Corrected: For guests the app shows a gold-gradient JOIN NOW pill where the profile icon goes. The design has no JOIN NOW anywhere: guest Discover (S-09) shows the same top bar as S-10 (logo, WOMEN, MEN, Mystery coins, Profile, Filters row). Change 2 therefore also means removing JOIN NOW from the header, which in turn removes the header's use of the accent gradient, ctaSmall and joinShadow, and showing the coins pill and profile to guests. Renaming WOMAN/MAN to WOMEN/MEN also breaks DiscoverHeader.test.tsx and the src/test/discover.ts helper.
  - Evidence: DiscoverHeader.tsx:61-83 (isCustomer ? profile : JOIN NOW Gradient); Penpot 01 · App: S-09 'Top bar' children = Shazlo logo, WOMEN, MEN, Mystery coins, Profile, Filters row; no text 'JOIN NOW' on any S-NN board; src/features/feed/__tests__/DiscoverHeader.test.tsx:32 getByRole('tab', {name: 'WOMAN'}).
- **KIT-COMP** [missed] Change 8 build: 'A row of size chips … Tapping another size picks it (S-29)'; coreApi lists no Core need for it
  - Corrected: Core has no mutation that changes a bag line's size. Picking another size means cartRemove plus cartAdd (two calls, not atomic) or a new Core mutation. The BagCart fragment does not fetch product.variants, so in-card chips need that fragment extended, and every cart operation returns it. This also reverses a recorded decision that the bag size is read-only (2026-12-16).
  - Evidence: shazlo-server/schema.graphql:285-288 (cartAdd, cartSetQuantity, cartRemove, closetAddToCart only); app-expo/src/features/cart/api/bag.ts:14-40 (variant {id size pricePaise mrpPaise inStock}, product has no variants); BagItem.tsx:33-34 'Left out on purpose: changing the size in the bag (decided 2026-12-16: read-only)'.
- **KIT-COMP** [wrong] Change 8 evidence: BagItem draws … 'Size: S' text
  - Corrected: A sold-out line does not show 'Size: S'. It shows the red line 'Size S just sold out.' in 13/600 #C2413B (soldOutText), with a red 'Not included' pill (#FDECEB / #C2413B) in place of the stepper. The red message already exists; it needs the new copy 'Size: S · not available' at 14/600. The design's bag piece has no 'Not included' pill.
  - Evidence: BagItem.tsx:104-107 (notIncluded), 139-141 (soldOutMessage with bag.sizeSoldOut), 227-230; en.json:341 "sizeSoldOut": "Size {{size}} just sold out."; Penpot Kit 'Size: S · not available' 14/600 #c2413b.
- **KIT-ICONS** [unsupported] Change 7: 'hand' and 'pinch' are lesson glyphs; for the four-swipe lesson use MCI gesture-tap/hand-pointing-up for hand and MCI arrow-expand for pinch
  - Corrected: Only the hand is used in the lesson. S-02 to S-05 (right, left, up, down) use the icon groups Star, Like/Pass/Bag/Closet, Hand and Direction. No screen on page 01 has a pinch icon, so pinch needs no replacement glyph for change 7. The hand in the lesson shows a drag; it is not a tap.
  - Evidence: Penpot 01 · App: S-02…S-05 svg icon groups = Star, Like|Pass|Bag|Closet, Hand, Direction; full list of svg icon groups on all 43 screens contains no pinch/expand/zoom glyph.
- **KIT-ICONS** [wrong] Glyphs whose shape differs: 'Chat is not used'
  - Corrected: The app does use a chat glyph: Ionicons 'chatbubble-outline' (a round bubble with no lines) for the Messages target in ShareSheet. The kit's chat glyph (a square bubble with two lines) would replace it there.
  - Evidence: app-expo/src/ui/patterns/ShareSheet.tsx:71-72 { key: 'messages', icon: 'chatbubble-outline' }.
- **KIT-COMP** [missed] Primary button: app 'Button primary: 52 high, radius 12, label 15/600'; screens mostly use 54
  - Corrected: Button already has a size='large' variant: 54 high, radius 14, label buttonMedium 16/600. That matches the 5 design primary buttons at 54h r14 16/600. The 16 at 54h r12 16/600 need a 54-high option with radius 12, or a new default. A token-only change will not cover both.
  - Evidence: Button.tsx:24-27, 72 (LARGE_HEIGHT 54), 92 (radii.lg when large), 101 (buttonMedium); typography.ts buttonMedium 16/600; Penpot 01 · App navy buttons: '54h r12 16/600' ×16, '54h r14 16/600' ×5.
- **KIT-LANG** [wrong] Radii: 'sheets 20 (design 24)'
  - Corrected: ShareSheet already uses 24. Only NewClosetSheet, SaveToClosetSheet and SizesSheet use 20.
  - Evidence: ui/patterns/ShareSheet.tsx:176 borderTopLeftRadius: 24; NewClosetSheet.tsx:138, SaveToClosetSheet.tsx:295, SizesSheet.tsx:121 = 20.
- **KIT-LANG** [missed] Specs: 'Surface #F5F5F7 (Liked, Bag, Stores backgrounds) -> surfaceSoft, same value' (no difference listed)
  - Corrected: The token value matches, but the Liked screen does not use it. In the design S-20 Liked Stuff has a #F5F5F7 background; LikedScreen's root is white. Bag already uses surfaceSoft.
  - Evidence: Penpot S-20 'Background' 390x844 fill #F5F5F7 (also S-28, S-29, S-38); app-expo/src/features/liked/screens/LikedScreen.tsx:176 root backgroundColor: colors.background; CartScreen.tsx:237 colors.surfaceSoft.
- **KIT-COMP** [unsupported] coreApi: Filter row options (Brand, Price, Product, Color, Size) — 'partly' via feedFilterOptions(gender) and feed(input)
  - Corrected: The verdict 'partly' stands, but the gaps were not named:
- FeedInput has no size filter, so the Size pill has no Core support.
- FilterOptions has no brand list, only stores, categories, colors, materials, priceRange and cities. FeedInput.brands exists, but its options would have to come from stores.
- app-expo has no feedFilterOptions operation yet.
  - Evidence: shazlo-server/schema.graphql:210-222 FeedInput (gender, min/maxPricePaise, fabric, categories, vendorIds, source, minDiscountPercent, colors, cities, brands; no sizes); :224-231 FilterOptions; grep in app-expo/src finds no feedFilterOptions/FilterOptions.
