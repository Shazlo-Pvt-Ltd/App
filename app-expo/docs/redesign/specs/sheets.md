# sheets

## Group findings

Penpot was reached after a long wait: the plugin tab was suspended in the background. The Browser-pane tab at design.penpot.app is signed out, so the plugin runs in another browser. Light boards on page 01: S-15 b52a743b-8e21-8095-8009-1938a2ee05f2, S-16 …1938dbffef03, S-17 …193902c7e911, S-18 …19394d281ceb. Dark boards on page 02: …19431329576b, …19433eb8961b, …19437e257994, …1943bc3c6690.

GROUP-WIDE
1. Shared sheet chrome (S-15 and S-17, and S-23 too): scrim #000000 at 45%, sheet #FFFFFF with top corners 24, grabber 40x5 r3 #D1D1D6 sitting 10 from the sheet top. None of the existing app sheets match:
   - SaveToClosetSheet, NewClosetSheet and SizesSheet use scrim rgba(17,17,17,0.5), top radius 20 and a 40x4 grabber.
   - ui/patterns/ShareSheet uses scrim rgba(0,0,0,0.42) with radius 24.
   Build one ui/patterns/BottomSheet (Modal, scrim tap closes, grabber, safe-area bottom) with the design values, and move these sheets onto it.

2. Primary button: S-16, S-17 and S-18 use 54 tall, r12, #143A5E, label Inter 16/600 white. S-15 uses r14. In ui/primitives/Button.tsx, `primary` is 52/r12 and `size="large"` is 54/r14. Add a 54/r12 size (or make `large` keep r12 for primary).

3. Design hex values that already have tokens:
   - #143A5E = brand
   - #E7EFF6 = closetPill (also the selected filter chip and the COMING SOON chip, so rename it to something like brandTint)
   - #FFF4CC = viewerSoft (coin halo)
   - #F5F5F7 = surfaceSoft
   - #F2F2F4 = surface
   - #C7C7CC = borderButton (inputs and off-checkbox in the design; the app uses borderControl #AEAEB2 there)
   - #D1D1D6 = sheetHandle (also the unselected chip border)
   - #EFEFF2 = tabBorder (slider track, sheet divider)
   - #4A4A50 = textSecondary
   - #6B6B72 = textTertiary
   - #F6C752 = goldSolid (coin count)
   - #7A451E = returnText
   New token: coin bronze #C98A12.

4. Dark "Ink and paper" palette, as used by these four screens (phase C):
   - #0E0B09: page background
   - #17120E: tab bar, chip, and text on gold
   - #1A1512: sheet, input, unselected chip, off-checkbox
   - #241D19: raised tile, segmented track, selected chip, coin pill
   - #2E2622: divider, slider track
   - #3A302A: coin pill border
   - #4A3F37: grabber, control borders
   - #FFFCE3: primary text and icons
   - #D9CFC2: secondary text
   - #B5AA9C: tertiary text
   - #FAB62A: accent. In dark the primary button is gold (#FAB62A) with label #17120E; checkboxes, the slider and the selected-chip border are gold too.
   - Scrim: #000000 at 60%.
   Today app.config.ts:77 sets userInterfaceStyle 'light', and colors.ts has only one palette.

5. Feature flag: app-expo has no flag mechanism (grep finds none). Suggestion: add `extra.features.mysteryCoins` in app-expo/app.config.ts (on for development and preview, off for production), parse it in src/lib/env.ts, and read it in DiscoverHeader.

6. Core has no coins API. The schema has no coin or reward field anywhere. The DB does have UserProfile.rewards_balance (shazlo-server/shazlo/users/models.py:87), but nothing exposes it.

7. Filters plumbing is missing end to end:
   - features/feed/api/feed.ts:48-50 sends only `{ gender }`, and FeedGender is 'WOMEN' | 'MEN' (feed.ts:42).
   - The deck controller is keyed on gender only (setGender drops the deck).
   - Plan: one FeedFilters state shared by Discover and a new Filters route (a small store or context, held by the route layer). Pass the whole FeedInput to fetchSlate, and change setGender to setFilters, which drops the deck and loads again. Add a feedFilterOptions query in features/feed/api.

8. Entry points for S-15 and S-16 sit in the Discover top bar, which the S-10 group owns: the coin pill, the filter button, and the Brand / Price / Product / Color / Size pills, all named "→ S-16" in the design. Neither the pill nor the filter row exists in the app (DiscoverHeader.tsx:25; DeckScreen.tsx:246-247). The app's switch also reads WOMAN / MAN (en.json discover.woman/man), where the design says WOMEN / MEN.

9. New en.json strings are needed for S-15 and S-16 (copy listed in each spec), plus S-18 "Change filters".

## S-15 · Mystery coins — not-built

**Route:** none (a sheet over Discover; route /(tabs)/index)

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/components/DiscoverHeader.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/__tests__/DiscoverHeader.test.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/screens/DeckScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/(tabs)/index.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/env.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/app.config.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/i18n/en.json

### Changes
- **Change 1** (in app: no). Evidence: DiscoverHeader.tsx:25 says "The design's coins counter is left out on purpose". DiscoverHeader.test.tsx:38-41 checks that no coins label exists. The app has no sheet, component or strings for coins.
  - Build: 1) CoinPill in DiscoverHeader, between the WOMEN/MEN switch and the profile button, shown only when the mysteryCoins flag is on. Size 63x32, r16, #143A5E. Inside: the coin-stack image at 32x24 (export the Penpot image fill of shape b52a743b-8e21-8095-8009-1938be28fb54, source 75x57, named 'coin'), inset 3 left and 4 top. Then, 6 to its right, the count in Inter 15/700 #F6C752; right padding about 11. Give it a 44 touch target. a11y label: 'Mystery coins, {count}'. With no Core API the count is a literal 0.
2) MysteryCoinsSheet (features/feed/components, or a new features/coins) on the shared BottomSheet, opened by the pill. 'Got it', a scrim tap and Back all close it.
3) Flag plumbing (app.config extra, then env.ts).
4) Strings.
5) Tests for the pill with the flag on and off, and for the sheet opening and closing.
The sheet is the same for guests and customers. The design draws no guest top bar with the pill; decide whether guests see it next to JOIN NOW.
- **Change 4** (in app: no). Evidence: app.config.ts:77 sets userInterfaceStyle: 'light'. ui/tokens/colors.ts has a single light palette.
  - Build: Phase C. Dark S-15:
- scrim #000 at 60%
- sheet #1A1512, grabber #4A3F37
- halo #FAB62A at 16%
- chip #17120E with text #FAB62A
- title #FFFCE3, body #D9CFC2
- tiles #241D19; tile titles and icons #FFFCE3; tile subtitles #B5AA9C
- Got it #FAB62A with label #17120E
- coin pill #241D19 with a 1px #3A302A border

### Other differences
- [major] Whole sheet missing — design: A bottom sheet over Discover, opened by the coin pill — app: No coin pill and no sheet
- [minor] Collection switch copy in the top bar behind the sheet (S-10 owns it) — design: WOMEN / MEN — app: WOMAN / MAN (en.json discover.woman/man)

### Specs

Overlay on S-10: the top bar, the swipe card and the tab bar show underneath. Coordinates are on the 390x844 board.

SCRIM: full screen, #000000 at 45%. Tapping it closes the sheet.

SHEET: 390 wide x 522 tall, from y322 to the bottom. #FFFFFF; top corners 24, bottom corners 0. Content is centred, with side insets of 24.

Top to bottom:
1. Grabber: 40x5, r3, #D1D1D6, 10 below the sheet top, centred.
2. Coin halo, 21 below the grabber: a 120 circle in #FFF4CC. Centred inside it, an 84x84 'mystery coin' vector:
   - two stacked ellipses 59.5x36.4: the back one #C98A12, the top one #F6C752 and 11.2 higher
   - on top, an ellipse 37.1x21.7 outlined 0.9 #C98A12
   - a '?' stroked 0.7 #7A451E
   Export it as SVG from shape b52a743b-8e21-8095-8009-1938a85740ef.
3. COMING SOON chip, 13 below the halo: 118x22, r11, #E7EFF6. Text 'COMING SOON', Inter 12/600, letter-spacing 0.4, line-height 1.2, #143A5E, centred.
4. Title, 15 below the chip: 'Mystery coins', Inter 26/700, letter-spacing -0.5, line-height 1.2 (31), #111111, centred.
5. Body, 10 below the title: 'You receive coins on the swipes you do and how well you make closets.' Inter 15/400, line-height 1.5 (22.5), #4A4A50, centred, max width 300 (two lines).
6. Two tiles, 17 below the body: each 166x104, r14, #F5F5F7, 10 apart, filling the 24 insets. Inside each, centred:
   - a 22 outline icon, stroke 1.7 #111111, 16 from the tile top (left tile: heart; right tile: bookmark)
   - the title at tile top +44, Inter 15/600, line-height 1.2, #111111: 'Swipe' | 'Build closets'
   - the subtitle at tile top +66, Inter 12/400, #6B6B72: 'Every swipe counts' (line-height 1.2) | 'Better closets, more coins' (line-height 1.35, wraps in 126 width to two lines)
7. Button, 20 below the tiles: 'Got it', 342x54, r14, #143A5E, label Inter 16/600 #FFFFFF. Closes the sheet.
8. Bottom padding 34, plus the safe area.

COIN PILL (top bar, the trigger): 63x32, r16, #143A5E, at x267 y19. It sits 19 right of the MEN tab and 6 left of the 40x40 profile box. Inside:
- coin-stack image 32x24 at (3,4)
- count '0', Inter 15/700, line-height 1.2, #F6C752, at x41 inside the pill

FLOW: tap outside closes; Got it closes.

DARK: scrim #000 at 60%; sheet #1A1512; grabber #4A3F37; halo #FAB62A at 16%; chip #17120E with text #FAB62A; title #FFFCE3; body #D9CFC2; tiles #241D19 with titles and icons #FFFCE3 and subtitles #B5AA9C; button #FAB62A with label #17120E; pill #241D19 with a 1 #3A302A border.

### Core API
- The coin balance for the pill's count — no — type Me { id role email phone firstName gender } has no coins field, and Query has no coins query. The DB column UserProfile.rewards_balance (shazlo-server/shazlo/users/models.py:87) exists but is not exposed. Ask Core for `Me.coinBalance: Int!` backed by rewards_balance. Until then, show a literal 0 behind the flag.
- A remote on/off switch, so the flag need not be a build setting — no — type PublicConfig { signInMethods termsVersion privacyVersion minAppVersion webBaseUrl paymentMethods onlinePaymentsEnabled } has no coins flag. Possible later: `PublicConfig.coinsEnabled: Boolean!`.
- Earning rules and history (only once 'COMING SOON' goes) — no — Nothing in the schema. A future `coinEvents(cursor, limit): [CoinEvent!]!` would carry {id, amount, reason SWIPE|CLOSET, createdAt}. The sheet as designed needs no data; its copy is static.

### Risks
- The copy promises coins for swipes and closets, but Core has no ledger. A pill that reads 0 forever may mislead, so keep the flag off in production until Core exposes a balance.
- Header width: logo 104 + switch + 63 pill + profile 40-44 + paddings is about 366dp, so it overflows or clips on 360dp phones. The S-10 group must lay out the top bar with the pill (shrink the logo or the gaps).
- The coin-stack image is a raster in Penpot (75x57). Export it at 2x or 3x for crisp rendering. The older app's app/src/assets/images/coin.png is a different (512x512) image.
- No guest version of the top bar with the pill exists in the design. Guests get JOIN NOW in the profile slot (DiscoverHeader.tsx:121-143); decide whether the pill shows for them.

## S-16 · Filters — not-built

**Route:** none. Suggested: src/app/filters.tsx, registered in src/app/_layout.tsx as a full-screen modal (no tab bar)

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/api/feed.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/deck/deckController.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/hooks/useDeck.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/screens/DeckScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/components/DiscoverHeader.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/_layout.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/docs/adr/0007-mvp-scope-follows-final-designs.md

### Changes
- **Change 2** (in app: no). Evidence: The top bar's filter row is the way into S-16; its shapes are named 'Filter button → S-16', 'Brand → S-16', 'Price → S-16', 'Product → S-16', 'Color → S-16' and 'Size → S-16'. The app leaves the row out: DeckScreen.tsx:246-247 says "The design's filter row (44dp) is left out until the filters are built".
  - Build: The S-10 group builds the row. This screen needs it to push /filters. Optionally, a pill can scroll to its own section (Price → Price, Product → Category).
- **Change 4** (in app: no). Evidence: app.config.ts:77 sets userInterfaceStyle 'light'.
  - Build: Phase C. Dark S-16:
- background #0E0B09; all text and icons #FFFCE3; unselected segment labels #D9CFC2
- segmented track #241D19; selected segment #1A1512
- slider track #2E2622; range #FAB62A; thumbs #1A1512 with a 2 #FAB62A ring
- fields #1A1512 with a 1 #4A3F37 border
- selected chip #241D19 with a 1.5 #FAB62A border, tick and label #FFFCE3
- unselected chip #1A1512 with a 1 #4A3F37 border, label #FFFCE3
- Show results #FAB62A with label #17120E

### Other differences
- [major] Whole screen missing — design: A full-screen Filters page: Show, Price, Category, Fabric, Reset, Show results — app: No filters anywhere. fetchSlate sends only { gender } (feed.ts:48-50), and architecture.md:42 says "no filters in the MVP".

### Specs

A full-screen page with no top bar and no tab bar, on #FFFFFF. Content insets are 16. y is measured from the top of the safe area.

HEADER
- Close: a 40x40 button at x8 y16 holding a 24 'X' (12x12 strokes, 1.8, #111111). Goes back without applying.
- Title 'Filters' at x56: Inter 24/700, letter-spacing -0.4, line-height 1.2 (29), #111111, vertically centred on the close button (y22).
- 'Reset' right-aligned with a right inset of 19 (x330 to 371): Inter 15/600, #111111, underlined. Resets every control to the default (Show = the current collection, full price range, nothing ticked).

SHOW
- Label 'Show' at y74: Inter 18/600, line-height 1.2 (22), #111111.
- 8 below: a segmented control 358x46 (y104), #F2F2F4, r12, padding 4.
- Three equal segments, each 114x38, 3 apart.
- Selected segment: #FFFFFF, r10, shadow 0 1 3 rgba(0,0,0,0.08), label Inter 15/600 #111111.
- Others: label Inter 15/500 #4A4A50.
- Options: 'Women' | 'Men' | 'All'.

PRICE
- Label 'Price' at y182, 32 below the control.
- Range slider: the track runs x27 to 363 (336 wide), 3 tall, #EFEFF2, r2, centred on y215.5. The selected span is 3 tall, #143A5E.
- Two thumbs: 20x20 circles, #FFFFFF, with a 2 inner #143A5E ring. In the mock they sit at x60 and x212 for ₹500 to ₹3,000.
- 19 below the thumbs: labels 'Min' (x16) and 'Max' (x201), Inter 14/600, #111111 (y244).
- 1 below the labels: two inputs, 172x46 each (y262), 13 apart. #FFFFFF, a 1 #C7C7CC border, r10. Text Inter 15/400 #111111, inset 14, in rupees with ₹ and Indian grouping ('₹500', '₹3,000'). Numeric keyboard. The fields and the thumbs stay in sync.

CATEGORY
- Label 'Category' at y340, 32 below the fields.
- The chips start right under the label (y362, no gap). They wrap in rows: chips 40 tall, r20, padding 0 14, about 6 apart across and 8 apart down (48 row pitch).
- Selected chip: #E7EFF6 fill, a 1.5 inner #143A5E border, a 14 tick (stroke 2 #143A5E), 6 gap, then the label in Inter 15/600 #143A5E.
- Unselected chip: #FFFFFF, a 1 #D1D1D6 border, label Inter 15/400 #111111.
- In the mock: Kurtas (ticked), Dresses, Tops / Co-ords (ticked), Sarees, Bottoms.

FABRIC
- Label 'Fabric' at y480, 30 below the last category row.
- Chips at y502 in the same style: Cotton (ticked), Silk, Linen, Denim / Chanderi.

FOOTER
- 'Show results': 358x54 at y766 (24 above the bottom, plus the safe area), r12, #143A5E, label Inter 16/600 #FFFFFF.
- It applies the filters and returns to S-10 Discover. It stays pinned while the sections scroll above it.

STRINGS: Filters, Reset, Show, Women, Men, All, Price, Min, Max, Category, Fabric, Show results, Close (a11y). Option labels come from Core.

### Core API
- The options the screen offers — yes — Query.feedFilterOptions(gender: ProductGender = null): FilterOptions!, where type FilterOptions { priceRange: PriceRange, categories: [CategoryOption!]!, colors: [ColorFamily!]!, materials: [MaterialOption!]!, stores: [StoreOption!]!, cities: [String!]! }. Reload it when Show changes.
- Show: Women / Men / All — yes — FeedInput.gender: ProductGender = null (enum WOMEN MEN UNISEX). All means null, not UNISEX; feedFilterOptions(gender: null) covers everything.
- Price slider bounds — yes — FilterOptions.priceRange: PriceRange, where type PriceRange { minPaise: Int! maxPaise: Int! }. It is nullable: null when nothing matches.
- Price Min and Max — yes — FeedInput.minPricePaise: Int, maxPricePaise: Int. Values are paise, so rupees x 100. Core refuses min > max with code validation_error, field 'price' (feed/services.py _validate_filters).
- Category chips — yes — FilterOptions.categories: [CategoryOption!]! { slug name count } into FeedInput.categories: [String!] (slugs, at most 20)
- Fabric chips — yes — FilterOptions.materials: [MaterialOption!]! { name count }, capped at 50 (MAX_MATERIALS), into FeedInput.fabric: [String!] (at most 20, compared ignoring case). Names can be lowercase in the catalog (the seed has 'cotton'), so title-case them for display.
- Brand filter (the top-bar 'Brand' pill links to S-16) — partly — FeedInput.brands: [String!] and vendorIds: [UUID!] exist. FilterOptions has only stores: [StoreOption!]! { vendorId name city }, with no list of big-label brands. S-16 has no Brand section.
- Color filter (the top-bar 'Color' pill) — yes — FilterOptions.colors: [ColorFamily!]! and FeedInput.colors: [ColorFamily!] (BLACK WHITE BLUE BEIGE GREY GREEN PINK MULTICOLOUR). S-16 has no Color section.
- Size filter (the top-bar 'Size' pill) — no — FeedInput has no size field, and FilterOptions has no sizes.
- Unused by the design — yes — FeedInput.minDiscountPercent, cities, source; FilterOptions.cities

### Risks
- The design does not agree with itself. The top bar's Brand, Color and Size pills all link to S-16, but S-16 has only Show, Price, Category and Fabric, and Core has no size filter. Decide: add Color (and Store or Brand) sections, or drop those pills.
- Show duplicates the top bar's WOMEN/MEN switch, and 'All' has no state in the top bar. The deck is keyed on FeedGender 'WOMEN'|'MEN' (feed.ts:42; useDeck.ts:15). It must take the whole FeedInput, and every change must drop the deck and reload, as setGender does now.
- Options depend on Show. When it changes, reload feedFilterOptions and drop ticked categories or fabrics that are no longer offered. Price bounds change too.
- No range-slider library is installed. Build a dual-thumb slider on react-native-gesture-handler 3.3 and reanimated 4.7, and pick a step (for example ₹100).
- Whether filters persist across launches (MMKV) or only per session is not decided.
- feedFilterOptions shares Core's FEED_PER_USER rate limit with feed. Avoid refetching it on every keystroke.

## S-17 · Save to closet — needs-changes

**Route:** No route of its own: a modal sheet from useSaveToCloset(), drawn by /(tabs)/index (down-swipe), /liked/[id], /product/[id], /(tabs)/cart and /bag/[lineId]

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/components/SaveToClosetSheet.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/hooks/useSaveToCloset.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/components/NewClosetSheet.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/domain/closetCard.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/(tabs)/index.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/liked/[id].tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/liked/components/LikedItem.tsx

### Changes
- **Change 4** (in app: no). Evidence: SaveToClosetSheet.tsx:289-358 uses only the light tokens; app.config.ts:77 sets 'light'.
  - Build: Phase C. Dark S-17:
- scrim #000 at 60%; sheet #1A1512; grabber #4A3F37
- title #FFFCE3; subtitle #D9CFC2; closet names #FFFCE3; meta #B5AA9C
- avatars #FAB62A with a 1.5 #1A1512 ring
- checkbox on #FAB62A; checkbox off #1A1512 with a 1.5 #4A3F37 border
- divider #2E2622; New closet tile dashed #4A3F37
- Save button #FAB62A with label #17120E

### Other differences
- [major] Price line under the title — design: 'Denim Boyfriend Shorts · ₹999': title · price only, Inter 14/400 #4A4A50 — app: Title · price plus the struck-through MRP and a bold '% off' (SaveToClosetSheet.tsx:136-149), at 13
- [minor] Sheet corners and scrim — design: Top radius 24; scrim #000000 at 45% — app: Radius 20 (:295-296); scrim rgba(17,17,17,0.5) (:291)
- [minor] Grabber and head spacing — design: Grabber 40x5 r3, 10 from the top; head 11 below the grabber; first row 24 below the thumbnail — app: 40x4 r999 (:302); paddingTop 8, gap 12 (:297-300), so the head is about 24 from the top and the rows about 18 below it
- [minor] Thumbnail radius — design: 44x58, r6 — app: 44x58, r12 (:304)
- [minor] Close button — design: 40 box flush with the right inset (x334 to 374); 24 glyph, stroke 1.8 #111111 — app: Ionicons close 22; box has marginRight -8 (:158, :310)
- [minor] Closet row size — design: 52 tall, 9 apart (61 pitch) — app: minHeight 60, paddingVertical 6, no gap (:314)
- [minor] Closet cover mosaic — design: 44x44, r6, white fill; four 21x21 photos 2 apart — app: 48x48, r8; 22.5 tiles 3 apart; blank tiles in colors.surface (:316-318)
- [minor] Closet name and meta type — design: Name Inter 16/600 #111111; meta Inter 14/400 #6B6B72, 3 below the name; lock 14, stroke 1.8 — app: Name 15/600 (:319); meta 13 (:335); lock 13 (:211); gap 2
- [minor] Member avatars — design: 18 circles, all #143A5E, 1.5 white ring, 13 pitch (overlap 5); two-letter initials ('RS', 'PM', 'NK') in Inter 8/600 white; 7 gap before the count — app: 20 circles, 2 ring, first one brandDeep #103C64, pitch 15; one initial in 9/600 (:200-209, :322-334)
- [minor] Checkbox — design: 22, r4. Off: white with a 1.5 #C7C7CC border. On: #143A5E with a white tick, stroke 3 — app: Off border borderControl #AEAEB2 (:341); tick is Ionicons checkmark 16 (:219)
- [minor] Divider above New closet — design: #EFEFF2, 11 below the last row; New closet 8 below it — app: colors.border #ECECEF; marginTop 6 (:347)
- [minor] New closet row — design: 48 tile, r8, dashed 1.2 #C7C7CC, plus 22 stroke 1.6; label Inter 16/500 #111111, 15 from the tile — app: Dashed 1 #AEAEB2 (:348-357); label 15/600 (:235); gap 12
- [minor] Save button — design: 54 tall, r12, 16 below New closet, 24 bottom inset; 'Save to 2 closets' — app: Button primary, 52 tall (Button.tsx:44); disabled 'Save to 0 closets' when nothing is ticked (:246-251)

### Specs

Overlay on S-10: the top bar, card and tab bar sit under a #000000 scrim at 45%. Tapping the scrim goes back.

SHEET: 390 wide x 504 tall (y340 to the bottom), #FFFFFF, top corners 24. Insets 16.

Top to bottom:
1. Grabber 40x5, r3, #D1D1D6, 10 from the top.
2. Head, 11 below the grabber:
   - product photo 44x58, r6
   - 12 gap
   - a text column:
     - title 'Save to closet', Inter 19/600, line-height 1.2, #111111 (y376)
     - 3 below: '{title} · {price}', Inter 14/400, #4A4A50, one line, e.g. 'Denim Boyfriend Shorts · ₹999'
   - Close: a 40x40 box at the right inset (x334 to 374), 24 'X' stroke 1.8 #111111. Goes back.
3. Closet list, 24 below the photo: rows 358 wide x 52 tall, 9 apart. Each row:
   - cover mosaic 44x44 (2 from the row top), r6, white; 2x2 photos 21x21 with a 2 gap
   - 16 gap
   - name: Inter 16/600, #111111
   - meta line, 3 below the name:
     - shared closet: overlapping 18 avatars (#143A5E, 1.5 white ring, 13 pitch, two-letter initials in Inter 8/600 white), 7 gap, '{n} items' in Inter 14/400 #6B6B72
     - private closet: a 14 lock (stroke 1.8 #6B6B72), 6 gap, '{n} items'
   - right: a 22 checkbox, r4, vertically centred. Off: #FFFFFF with a 1.5 #C7C7CC border. On: #143A5E with a white tick (stroke 3).
   - Mock rows: Diwali looks (RS PM NK · 8 items, ticked), Office wear (lock · 5 items), Wedding guest (RS AJ · 12 items, ticked), Weekend (lock · 2 items).
4. Divider: 1, #EFEFF2, 11 below the last row.
5. 'New closet' row, 8 below the divider, 48 tall: a 48 tile with r8 and a dashed 1.2 #C7C7CC border holding a 22 plus (stroke 1.6 #111111); 15 gap; 'New closet' in Inter 16/500 #111111. Opens S-23 (the New closet sheet).
6. Button, 16 below: 'Save to {n} closets', 358x54, r12, #143A5E, label Inter 16/600 #FFFFFF. Saves and goes back.
7. 24 bottom inset, plus the safe area.

### Core API
- The person's closets with members and items — yes — Query.closets: [Closet!]!, where type Closet { id name members: [ClosetMember!]! items: [Product!]! entries itemCount }
- Save to the ticked closets — yes — Mutation.closetAddItem(closetIds: [UUID!]!, productId: UUID!): [Closet!]!
- New closet — yes — Mutation.closetCreate(name: String!): Closet!
- Two-letter initials on the avatars — no — type ClosetMember { id: UUID! firstName: String! role: ClosetRole! } has no last name. Either keep one initial, or ask Core for a lastName or initials field.

### Risks
- The design's way in from the Liked grid ('the closet button on Liked', S-20) is not built. P4b report §6 says "The Liked grid's tile icons for closet and bag are not built", and LikedItem.tsx:26 agrees. Only the Liked card (/liked/[id]) offers Add to closet. The S-20 group owns this.
- Moving SaveToClosetSheet, NewClosetSheet and SizesSheet onto a shared BottomSheet with the design's 24 radius and 45% scrim changes all three. Recheck their tests (SaveToClosetSheet.test.tsx and others).
- Dropping MRP and % off from the head follows the design, but drops information that change 3 shows everywhere else. Confirm with the owner.
- Keep the app's behaviour where the design is silent: closets already holding the piece show ticked and fixed with 'Already saved here', and viewer-only closets are hidden (P4b decisions).

## S-18 · You have seen it all — needs-changes

**Route:** /(tabs)/index (Discover), when deck.status is 'seen_all'

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/components/SeenAll.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/screens/DeckScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/deck/deckController.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/api/feedRestart.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/i18n/en.json

### Changes
- **Change 1** (in app: no). Evidence: S-18's top bar shows the coin pill (its notes list 'Top bar → WOMEN, MEN, coins, profile, filters'). DiscoverHeader.tsx:25 leaves the coins out.
  - Build: Nothing extra here: it comes with the S-10/S-15 coin pill.
- **Change 2** (in app: partly). Evidence: Logo, switch and profile exist (DiscoverHeader.tsx:87-145). The filter row is missing (DeckScreen.tsx:246-247), and the switch reads WOMAN/MAN.
  - Build: The S-10 group builds it. Whatever S-18 shows sits between the filter row (ends at y96) and the tab bar (starts at y772).
- **Change 4** (in app: no). Evidence: DeckScreen.tsx:220 hard-codes the light gradient; app.config.ts:77 sets 'light'.
  - Build: Phase C. Dark S-18:
- background #0E0B09 instead of the gradient
- title #FFFCE3; body #D9CFC2
- button #FAB62A with label #17120E
- 'Change filters' #FFFCE3
- tab bar #17120E

### Other differences
- [major] 'Change filters' link — design: 'Change filters', Inter 15/500, line-height 1.2, #111111, underlined, centred, 27 below the button. Opens S-16. — app: Missing. SeenAll.tsx:15 says "Its 'Change filters' link comes with the filters, after P2". SeenAllProps has only onStartAgain and busy.
- [major] Photo composition — design: Two upright photos with no rotation and no shadow, in a 132x140 group: back 80x110 at (0,26), opacity 0.6, r12; front 108x140 at (24,0), r12 — app: Two tilted photos (-10° and 7°) with a drop shadow: back 90x124 at 55%, front 96x132, r14, in a 120x150 box (SeenAll.tsx:42-56)
- [minor] Photo source — design: A product photo (model in a beige blazer and jeans) — app: assets/design/welcome/01.jpg and 02.jpg (SeenAll.tsx:11-12)
- [minor] Button width and radius — design: 318x54 at x36 (36 from each screen edge), r12 — app: About 286 wide (deck padding 16 + root padding 36: DeckScreen.tsx:250, SeenAll.tsx:41); size large gives r14 (Button.tsx:92)
- [minor] Title letter-spacing — design: Inter 26/700, letter-spacing -0.4, line-height 1.2 — app: letter-spacing -0.5, lineHeight 31 (SeenAll.tsx:57)
- [minor] Body width — design: 310 (x40 to 350) — app: About 286 (SeenAll.tsx:41 + DeckScreen.tsx:250)
- [minor] Vertical rhythm — design: Photos → title 42; title → body 10; body → button 25; button → link 27 — app: Photos → title 26 (marginBottom 14 + gap 12); title → body 12; body → button 28 (gap 12 + marginTop 16)

### Specs

Discover with the deck area replaced.

BACKGROUND: the Discover gradient, a vertical linear gradient:
- #5F5770 at 0
- #9C94AC at 0.13 (110)
- #D8D3E0 at 0.284 (240)
- #F4F2F7 at 0.427 (360)
- #FFFFFF at 0.569 (480)
It already matches DeckScreen.tsx:220-221.

The top bar (y14 to 96: logo, WOMEN/MEN, coin pill, profile, filter row) and the tab bar (y772 to 844; Discover, Closets, Stores, Liked, Bag) are as on S-10.

CENTRED BLOCK, vertically centred between the filter row and the tab bar:
1. Photo group 132x140 at x128, y236:
   - back photo 80x110 at (0,26), opacity 0.6, r12
   - front photo 108x140 at (24,0), r12
   - no rotation, no shadow
2. 42 below: 'You have seen it all', Inter 26/700, letter-spacing -0.4, line-height 1.2 (32), #111111, centred (y418).
3. 10 below: 'New pieces come in every day. Go through everything again, or change your filters.' Inter 15/400, line-height 1.45 (21.75), #4A4A50, centred, width 310 (x40), two lines.
4. 25 below: 'Start swiping again', 318x54 at x36 (y529), r12, #143A5E, label Inter 16/600 #FFFFFF. Calls feedRestart, then reloads the deck (S-10).
5. 27 below: 'Change filters', Inter 15/500, line-height 1.2, #111111, underlined, centred (y610). Opens S-16. Give it a touch area at least 44 tall.

The same screen also shows when the active filters match nothing.

### Core API
- Start swiping again — yes — Mutation.feedRestart: Boolean! (feedRestart.ts:6-10; shazlo-server feed/services.py:156 feed_restart moves the 'seen' marker)
- Reload the deck with the active filters — yes — Query.feed(input: FeedInput!): FeedBatch!. An empty products list leads to status 'seen_all' (deckController.ts:140).

### Risks
- 'A filter with no matches' and 'seen everything' are one state (seen_all whenever a slate comes back empty, deckController.ts:140). With narrow filters, 'Start swiping again' runs feedRestart and reloads into the same empty state. Consider showing Change filters first when filters are active, or telling the person their filters match nothing. The design uses the same copy for both.
- Add onChangeFilters to SeenAllProps and DeckScreenProps. The route pushes /filters, so features stay decoupled, as onSaveToCloset does.
- deck.reload() after feedRestart must keep the current filters once the deck is keyed on FeedInput (DeckScreen.tsx:164-177).

## Verifier corrections (118 claims confirmed)

- **S-15** [wrong] Risk: 'Guests get JOIN NOW in the profile slot (DiscoverHeader.tsx:121-143)'
  - Corrected: The behaviour is right but the line numbers are not. DiscoverHeader.tsx has only 116 lines. The guest JOIN NOW branch is at lines 70-83, and the customer profile button is at 61-69.
  - Evidence: app-expo/src/features/feed/components/DiscoverHeader.tsx:61-83, and the file ends at line 116.
- **S-18** [wrong] Change 2 evidence: 'Logo, switch and profile exist (DiscoverHeader.tsx:87-145)'
  - Corrected: Those lines do not exist (the file has 116). The logo is at 32-37, the WOMAN/MAN switch at 38-59, and the profile or JOIN NOW at 61-83. Lines 87-116 are the StyleSheet.
  - Evidence: app-expo/src/features/feed/components/DiscoverHeader.tsx:27-116
- **S-17** [wrong] Spec: 'cover mosaic 44x44 (2 from the row top)' and 'New closet row, 8 below the divider'
  - Corrected: The mosaic sits 4 below the row top, so it is centred in the 52 row. The New closet row starts 7 below the 1px divider's bottom edge (8 below its top).
  - Evidence: Penpot S-17 light: row 'Closet · Diwali looks' at y448 h52, 'Mosaic' at y452 h44. 'Line' at y694 h1, 'New closet → S-23' at y702.
- **S-17** [missed] Save button difference lists only the height ('Button primary, 52 tall (Button.tsx:44)'). Group-wide item 2 says a 54/r12 size is all that is needed.
  - Corrected: The label is also wrong. Primary uses the `button` typography, 15/600 (lineHeight 20), but the design's Save, Show results, Start swiping again and Got it are all Inter 16/600. The new 54/r12 size must also use the 16/600 label (buttonMedium), as `large` already does.
  - Evidence: app-expo/src/ui/primitives/Button.tsx:40-46 (primary text 'button'), :101 (large uses 'buttonMedium'). typography.ts:49 button 15/600, :53 buttonMedium 16/600. Penpot S-17 'Save to 2 closets' text is 16/600.
- **S-18** [missed] Group-wide item 2 option: 'make `large` keep r12 for primary'. S-18 button notes 'size large gives r14'.
  - Corrected: This is a hidden dependency. Primary size="large" is also used by HowItWorksScreen (the S-02 to S-05 lesson, change 7) and HelpScreen. Changing `large` to r12 also changes those screens, so check their designs first, or add a separate size.
  - Evidence: app-expo/src/features/account/screens/HowItWorksScreen.tsx:60, HelpScreen.tsx:69, SeenAll.tsx:33 (all size="large"). Button.tsx:92 borderRadius: large ? radii.lg (14).
- **S-17** [missed] coreApi: 'Two-letter initials ... Either keep one initial, or ask Core for a lastName or initials field.'
  - Corrected: This is a hidden dependency. The initial() helper in closetCard.ts is shared by ClosetsScreen, ClosetDetailScreen, ClosetShareScreen and ClosetJoinScreen, so a two-letter change affects all of them. ClosetJoinScreen uses ClosetInvitePreview.inviterFirstName, which also has no last name. coverPhotos() (the mosaic) is likewise shared with ClosetsScreen (S-22, change 10) and ClosetShareScreen.
  - Evidence: app-expo/src/features/closets/domain/closetCard.ts:11,25. Callers: ClosetsScreen.tsx:131,166; ClosetDetailScreen.tsx:216; ClosetShareScreen.tsx:103,168; ClosetJoinScreen.tsx:118. schema.graphql: ClosetMember/ClosetPerson have only firstName; ClosetInvitePreview.inviterFirstName.
- **S-17** [missed] Dark S-17 build list (scrim, sheet, grabber, title, subtitle, names, meta, avatars, checkbox, divider, New closet tile, Save)
  - Corrected: Also in dark: the mosaic's background is #0E0B09 (white in light), the tick on a ticked checkbox is stroke 3 #17120E, avatar initials are #17120E on the gold avatars, the lock icon is stroke 1.8 #B5AA9C, and the close X and plus are #FFFCE3.
  - Evidence: Penpot page 02, S-17 (…19437e257994): Mosaic fill #0e0b09; stroke #17120E 3 on the tick paths; RS/PM/NK text fill #17120e; stroke #B5AA9C 1.8 on the lock; close svg-path stroke #fffce3 1.8; plus stroke #FFFCE3 1.6.
- **S-16** [missed] Group-wide item 7 plan: 'change setGender to setFilters, which drops the deck and loads again'
  - Corrected: There is a hidden gotcha. setGender skips the reload by strict identity (`if (next === gender) return`), and useDeck re-runs it whenever the value's reference changes. A FeedInput object needs a structural equality check or a stable key; otherwise every re-render drops the deck. The collection also lives in DeckScreen's own useState (no route-level state), so it has to be lifted out before S-16's Show and the top-bar switch can share it.
  - Evidence: app-expo/src/features/feed/deck/deckController.ts:241-247; hooks/useDeck.ts:29 useEffect(() => deck.setGender(gender), [deck, gender]); screens/DeckScreen.tsx:55-56.
- **S-16** [missed] coreApi Brand filter 'partly': 'FilterOptions has only stores ... with no list of big-label brands'
  - Corrected: FilterOptions has no brand list, but Core does have one elsewhere. Query.stores(gender, search) returns StoreCard { kind LOCAL|LABEL, vendorId, brand, name, ... }, and a LABEL card's `brand` is what FeedInput.brands takes. FilterOptions.stores lists only vendors with a published BrandProfile, so it has no labels. app-expo has no operation for Query.stores (features/stores has no api folder).
  - Evidence: shazlo-server/schema.graphql:509-518 (StoreCard), Query.stores at the Query block; shazlo/catalog/selectors.py filter_options builds stores from BrandProfile only; the Store dataclass docstring says 'vendor_id or brand is what the feed's Stores filter takes'; app-expo/src/features/stores has only index.ts and screens/.
- **S-15, S-17** [missed] Change lists: S-15 lists only changes 1 and 4, and S-17 only change 4, while S-18 lists change 1 because 'S-18's top bar shows the coin pill'
  - Corrected: By the same test, the Discover top bar behind both sheets shows the coin pill and the full filter row: Filter button, Brand, Price, Product, Color, Size. So S-17 also shows change 1, and S-15 and S-17 both show change 2. Both come from the S-10 group's top bar; nothing extra to build here.
  - Evidence: Penpot S-15 'Top bar' children: 'Mystery coins' pill (x267 y19 63x32), 'Filters row' (y64). Penpot S-17 'Top bar' shows the same; dark S-17 has the 'Mystery coins' pill #241D19 with a 1 #3A302A border.
- **S-16** [unsupported] Spec: 'Reset ... resets every control to the default (Show = the current collection, full price range, nothing ticked)' and 'Show results stays pinned while the sections scroll'
  - Corrected: These are the mapper's choices, not the design's. The S-16 notes only say 'Show, price, category and fabric, then Show results'; Close → back; Show results → S-10. The mock's content ends at y590, so nothing scrolls. Mark the Reset defaults and the pinned footer as decisions for the owner.
  - Evidence: Penpot 'S-16 · Filters · Notes' text; S-16 last chip 'Chip · Chanderi' at y550 h40, 'Show results' at y766.
