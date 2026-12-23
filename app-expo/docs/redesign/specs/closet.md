# closet

## Group findings

All four screens in this group already exist in app-expo (built in P4b):
- `/closets/[id]` → `src/app/closets/[id].tsx` + `features/closets/screens/ClosetDetailScreen.tsx`
- `/closets/[id]/piece/[productId]` → `ClosetPieceScreen.tsx`
- `/closets/[id]/share` → `ClosetShareScreen.tsx`
- `/c/[token]` → `ClosetJoinScreen.tsx`

None of them need a new screen. What is left is the changes listed below plus restyling.

**Patterns that repeat across the group (fix once in the shared UI):**
- **Header.** The design uses 40x40 hit boxes at (8,18) with 24px icons (stroke 2, #111111). The title is Inter 24/700, line height 1.2, letter spacing -0.4, #111111, at x56 y22. The app's headers use 48 buttons and the Text variant `title`, which is 24/600 with letter spacing -0.3 (`typography.ts`). Consider adding a `screenTitle` token at 24/700, -0.4. Check with the other groups first.
- **Primary button.** Design: 54 high, radius 12, #143A5E, label 16/600 white. App `Button` primary: 52 high, radius 12, 15/600 (`Button.tsx:40-46`). This is a global decision.
- **Body text.** Design: 15/400, line height 1.4, #4A4A50. App: usually 14 with line height 20.
- **Avatars.** The design shows two-letter initials everywhere (RS, PM, NK), all #143A5E. Core has only `firstName` on `ClosetMember`, `ClosetPerson` and `ClosetInvitePreview.inviterFirstName`, so the app can only show one letter unless Core adds a last name or initial.

**Change 9 (S-24) is mostly built already.**
- Already in the app: tick pieces, Select all, the count line "N items · M selected", and the button "Add N to bag · ₹total" (`en.json:698`, `ClosetDetailScreen.tsx:318-327`).
- Still to build:
  - The tick style: a 32px white circle at 92% opacity, with a #C7C7CC border on the off box.
  - "Select all" stays visible until every addable piece is ticked. Today the app switches to "Clear" as soon as one piece is ticked.
  - The selected ring sits 2px outside the photo.
  - After adding, go to the bag (S-28). Today the app shows a toast and stays on the closet.
  - Keep the Pick sizes sheet in between. It is not in the design, but Core refuses sized pieces without a variant.

**Change 10 (staggered boxes) is not built.**
- The app uses a FlatList with `numColumns=2` and fixed 173x196 photos.
- The design uses two 173-wide columns with a 12 gap and 16 between boxes. Items alternate left and right in order (1 left, 2 right, 3 left…); this matches the design exactly, while placing each item in the shortest column does not. Photo heights vary between 180 and 214.
- Core's `ProductImage` has no width or height, so heights must come from a fixed per-index pattern (design: 200, 186, 180, 214, 190, 180…) or be measured when the photo loads.
- Build one shared StaggeredGrid in `ui/patterns` and reuse it for S-20, S-22 and S-24.

**Change 3 (S-25 card) is partly built.**
- `ProductCardFront` already shows the struck original price and "% off" in #FAB62A 13/700.
- Missing: the rating row ("4.5 ★ | 2.3k reviews"). Core has `Product.rating: Rating { average: Float!, count: Int! }` (nullable, added in #122). No app query selects it yet, and the generated types have no `Rating`.
- The comment in `ProductDetailsBody.tsx:15` ("Core has no ratings or reviews") is out of date.
- The card is shared with S-10, S-11, S-14, S-19, S-30 and S-39, so coordinate with the deck-card group.
- The S-25 card in the design also differs from the app's card in ways that are not part of change 3:
  - The photo covers only the top 475 of 624, above a solid #111111 base, instead of the whole card.
  - There is no brand line.
  - Photo segments and icons are white.
  - There is a Size guide link.

**Core has gained `closetRename` and `closetDelete` (#131).** The P4b More menu offers only Leave. The design does not show what the menu contains.

**Dark mode (change 4, page 02 "Ink and paper") for these screens:**
- Background #0E0B09
- Raised surface (members row, pills) #241D19
- Primary text #FFFCE3; secondary #D9CFC2; tertiary (brand line, "Added by", help text) #B5AA9C
- Primary button and accent: fill #FAB62A with label #17120E
- Outlined control: fill #1A1512, border #4A3F37
- Dividers and tab-bar line #2E2622; tab bar #17120E
- Circles over photos: #17120E at 88%
- Checkbox on and selected ring: #FAB62A
- Avatars: #FAB62A with initials #17120E
- "Turn off" link: #FFB08A

The app is light only today (`app.config.ts:77` sets `userInterfaceStyle: 'light'`, and `colors.ts` has one palette).

**Note on the Penpot connection.** The plugin tab was asleep for several minutes and kept dropping. Every value here was read after it woke, from the S-24 to S-27 boards and their Notes boards.

## S-24 · Diwali looks (one closet) — needs-changes

**Route:** /closets/[id]

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/closets/[id].tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/screens/ClosetDetailScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/components/SizesSheet.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/domain/closetDetail.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/api/closet.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/i18n/en.json

### Changes
- **Change 9** (in app: partly). Evidence: Already built:
- Ticking pieces: `toggle()` at ClosetDetailScreen.tsx:78-85.
- Select all, which picks only addable pieces: lines 238-252.
- Count line: `closetDetail.countSelected` ("{{count}} items · {{selected}} selected") at en.json:687.
- Button text: "Add {{count}} to bag · {{total}}" at en.json:698. It is rendered at lines 318-327; the total is computed at line 76 and formatted with `formatPaise` (gives ₹3,549).
- Pick sizes sheet: lines 147-151 and SizesSheet.tsx.

What differs:
- As soon as one piece is ticked, the link turns into "Clear" (line 250). The design still shows "Select all" with 2 of 8 ticked.
- The tick has no white circle behind it, and the off border is #AEAEB2 (`checkTarget` and `checkBox` at lines 505-524).
- The selected ring is drawn inside the photo (`imageChosen`, line 524 area: borderWidth 2, radius 8).
- After adding, the app stays on the closet and shows a toast (lines 139-144). The design goes to S-28 My Bag.
  - Build: 1. **Tick.** On each photo, place a 32x32 circle 8 from the top and 8 from the right edge, filled #FFFFFF at 92% opacity. Centre a 22x22 box with radius 4 inside it.
   - Off: fill #FFFFFF, 1.5px inside border #C7C7CC (`colors.borderButton`).
   - On: fill #143A5E with a white check, 14px icon box, stroke 3.
   - Keep the 40px touch target.
2. **Selected ring.** Draw a 2px #143A5E ring 2px outside the photo (photo size + 4, offset -2, radius 10). Do not use an inner border.
3. **Select all link.**
   - Show "Select all" (14/600 #111111) while not every addable piece is ticked.
   - When all are ticked, show "Clear". This state is not in the design: confirm with the user.
4. **Button.** Keep "Add N to bag · ₹total". Restyle it per the specs: 358x54, radius 12, label 16/600, no top border on the footer.
5. **After adding.**
   - If anything was added: go to the bag (`router.dismissTo('/cart')`, which dismisses the closet), as the flow says (Add 2 to bag → S-28). On partial failure, still show the reason.
   - The Pick sizes sheet stays in between for sized pieces.
6. **Total.** It sums the cheapest variant of each piece (`priceLine(product, null)`). When the sizes picked cost more, update the total in the sheet's button too.
- **Change 10** (in app: no). Evidence: The grid is a FlatList with `numColumns={2}`, column gap 12 and row gap 18 (ClosetDetailScreen.tsx:269-288, styles at line 489). Every photo has the same height: `width*(196/173)` at line 381.
  - Build: Replace the FlatList with a two-column staggered layout. Build it as a shared `ui/patterns` StaggeredGrid and reuse it on S-20 and S-22.
- **Columns.** Two columns 173 wide (`(width-32-12)/2`), 12 apart, 16 between boxes vertically.
- **Order.** Item i goes in column i%2. This matches the design: Denim left, Ajrakh right, Bandhani left, Chanderi right, Peach left, Red Floral right.
- **Photo height.** Varies from 180 to 214 at width 173. Use a fixed per-index pattern scaled to the column width so the layout does not jump while photos load: design order is 200, 186, 180, 214, 190, 180 (repeat). Core has no image dimensions.
- **Box height.** Photo height + 90 (8 + text block of 82).
- **Header.** The members row and count row become the scroll header.
- **Scrolling.** The grid scrolls under the white footer.
- **Change 4** (in app: no). Evidence: app.config.ts:77 sets `userInterfaceStyle: 'light'`. colors.ts has a single light palette.
  - Build: Phase C. Dark S-24 values:
- Background #0E0B09; title and names #FFFCE3.
- Members row #241D19. Avatars #FAB62A with a #241D19 ring and initials #17120E.
- Count line #D9CFC2; Select all #FFFCE3.
- Brand line and "Added by" #B5AA9C.
- Remove and checkbox circles #17120E at 88%.
- Checkbox on #FAB62A; off: fill #1A1512, border #4A3F37.
- Selected ring #FAB62A.
- Footer #0E0B09; button #FAB62A with label #17120E.

### Other differences
- [major] Where Add to bag leads — design: Add 2 to bag · ₹3,549 → S-28 My Bag — app: Stays on the closet, clears the selection and shows the toast "Added N to your bag" (ClosetDetailScreen.tsx:139-144)
- [major] Select all / Clear — design: "Select all" is shown while 2 of 8 are selected — app: The link turns into "Clear" as soon as anything is selected (lines 238-252)
- [major] Price line on each box — design: Price only (15/600 #111111). No original price, no % off. — app: Price 14/600 plus struck MRP (12, #8A8A90) and "% off" (12/700, #B7791F) (lines 415-423)
- [minor] Member avatars — design: 26 circles, all #143A5E, 1.5 inner ring #F2F2F4, overlapping 8 (step 18). Two-letter initials at 11/600. — app: 30 circles with a 2px ring #F5F5F7, overlapping 7. The first is #103C64. One-letter initial at 12/600.
- [minor] Members row — design: 358x44, fill #F2F2F4, radius 12. Text 15/400 #111111 starts 98 from the row's left edge (24 after the avatars). Invite: 14/600, + icon 16, gap 4, padding 0 6. — app: minHeight 48, fill #F5F5F7 (`surfaceSoft`), gap 10. Text 14/400. Invite 13/600, gap 2.
- [minor] Count row type — design: Count 14/400 #4A4A50. Select all 14/600 #111111, right-aligned. 20 below the members row, grid 11 below. — app: Both 13/400 #4A4A50. listHead gap 12, grid paddingTop 12.
- [minor] Box text — design: Brand 12/600 #6B6B72 (no tracking) at photo+8. Name 14/600 at +25. Price 15/600 at +47. "Added by" 13/400 #6B6B72 at +69. — app: Brand 11/700, letter spacing 0.2. Price 14/600. "Added by" 12. Card gap 2, photo marginBottom 6.
- [minor] Remove button — design: 36 circle at (6,6), #FFFFFF at 92%, X icon 16, stroke 2, #111111 — app: Same circle; close icon 18
- [minor] Header — design: 40x40 hit boxes at (8,18) and (330,18), 24px icons. Title 24/700, letter spacing -0.4, at x56 y22. — app: 48 buttons, header padding 12 4 0 4. Title is Text `title` (24/600, -0.3).
- [minor] Footer — design: White area 90 high, no border. Button 54 high, label 16/600. 12 above the button, 24 below. — app: 1px #ECECEF top border, padding 12/16/24. Button 52 high, 15/600.
- [minor] Extras in the app, not in the design — design: Not shown — app: Viewer note line, empty/loading/gone/failed states, Leave closet in More, toast notices. Keep them.

### Specs

S-24 Diwali looks, light. Board 390x844, background #FFFFFF. No status bar or tab bar is drawn.

HEADER
- Back: 40x40 hit box at (8,18), chevron-left 24, stroke 2, #111111. → S-22.
- Title (closet name) at x56 y22: Inter 24/700, line height 1.2, letter spacing -0.4, #111111.
- More: 40x40 at (330,18), horizontal three-dot icon 24, #111111.

MEMBERS ROW (→ S-26)
- Box at x16 y72, 358x44, fill #F2F2F4, radius 12.
- Avatars: 26x26 circles, fill #143A5E, 1.5 inner ring #F2F2F4, at row-x 12/30/48 (overlap 8), vertically centred (y81). Initials 11/600 #FFFFFF centred (RS, PM, NK).
- People text at row-x 98 (abs x114): 15/400 #111111 "You, Priya and Neha".
- Invite at abs (302,80), 70x28, row layout, gap 4, padding 0 6. Plus icon 16 #111111, then "Invite" 14/600 #111111.

COUNT ROW (y136)
- Left: "8 items · 2 selected" 14/400, line height 1.2, #4A4A50, x16.
- Right: "Select all" 14/600 #111111, right-aligned to x374.

GRID (top y164)
- Two columns, each 173 wide, at x16 and x201 (gap 12). 16 between boxes vertically. Items alternate left/right by index.
- Box = photo (173 x H, cover, radius 8) + text block. Box height = H + 90.
- Text block, relative to photo bottom:
  - +8: brand 12/600 #6B6B72 (h15)
  - +25: name 14/600 #111111 (h17), 1 line
  - +47: price 15/600 #111111 (h18), e.g. ₹999
  - +69: "Added by you / Added by Priya" 13/400 #6B6B72 (h16)
- Design photo heights: left 200 (Denim), 180 (Bandhani), 190 (Peach); right 186 (Ajrakh), 214 (Chanderi), 180 (Red Floral). Box tops: left 164/470/756; right 164/456/776.
- Remove: 36x36 circle at photo (6,6), fill #FFFFFF at 92%. X icon 16, stroke 2, #111111. Only for owners and editors.
- Checkbox: 32x32 circle, fill #FFFFFF at 92%, at photo top 8 and right 8 (photo-x 133). Inside, a centred 22x22 box with radius 4:
  - Off: #FFFFFF, 1.5 inner border #C7C7CC.
  - On: #143A5E with a white tick (14 box, stroke 3, path 8.2x5.5).
- Selected: a 2px #143A5E ring outside the photo (rect photo+4 at -2,-2, radius 10).

FOOTER
- White area y754 to 844, no border. The grid scrolls under it.
- Button at x16 y766, 358x54, fill #143A5E, radius 12. Label centred, 16/600 #FFFFFF, "Add 2 to bag · ₹3,549" (sum of ticked prices: 999 + 2,550). → S-28 My Bag.

FLOW
Back → S-22; Invite (members row) → S-26; any box → S-25; button → S-28.

DARK (page 02)
- Background and footer #0E0B09; title, names, prices, Invite and Select all #FFFCE3.
- Members row #241D19. Avatars #FAB62A with a #241D19 ring, initials #17120E.
- Count #D9CFC2; brand and "Added by" #B5AA9C.
- Remove and checkbox circles #17120E at 88%.
- Checkbox on #FAB62A; off: #1A1512 with border #4A3F37. Ring #FAB62A.
- Button #FAB62A, label #17120E.

### Core API
- Closet with members, pieces and who added each — yes — `Query.closet(id: UUID!): Closet`, where `Closet { id name members: [ClosetMember!]! entries: [ClosetEntry!]! itemCount }` and `ClosetEntry { product addedBy: ClosetPerson addedAt }`. Used by the CLOSET query in api/closet.ts:11-57.
- Add ticked one-size pieces to the bag in one call — yes — `closetAddToCart(closetId: UUID!, productIds: [UUID!]!): Cart!`. All or nothing; refuses pieces that need a size.
- Add sized pieces after Pick sizes — yes — `cartAdd(variantId: UUID!, quantity: Int!): Cart!`
- Remove a piece — yes — `closetRemoveItem(closetId: UUID!, productId: UUID!): Closet!`
- More menu: rename, delete, leave — yes — `closetRename(closetId, name): Closet!` and `closetDelete(closetId): Boolean!` (new in #131, not used by the app yet); `closetLeave(closetId): Boolean!`
- Two-letter member initials (RS, PM, NK) — partly — `ClosetMember { id firstName role }` and `ClosetPerson { id firstName }` have no last name, so only one letter is possible.
- Photo aspect ratio for staggered heights — no — `ProductImage { url: String! angle: String! position: Int! }` has no width or height.

### Risks
- Staggered layout without image sizes: use a fixed per-index height pattern, or measure with expo-image's onLoad (the layout jumps while photos load).
- Two columns of plain Views lose FlatList virtualization. Fine for small closets; for large ones consider @shopify/flash-list's masonry. That is a new native dependency: install with expo install and check SDK 58 compatibility.
- The StaggeredGrid is shared with the S-20 and S-22 groups. Agree its API once.
- Going to the bag after adding: /cart is a tab and the closet is a stacked screen. Decided: the closet is dismissed (router.dismissTo('/cart')); it does not stay underneath.
- The button total uses each piece's cheapest variant. After Pick sizes the real total can be higher, so update the total in the sheet's button.
- "Clear" once everything is ticked is not in the design. Confirm with the user.
- Tests in ClosetDetailScreen.test.tsx (Select all and Clear around lines 162 and 185) will need updating.

## S-25 · Piece in a closet — needs-changes

**Route:** /closets/[id]/piece/[productId]

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/closets/[id]/piece/[productId].tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/screens/ClosetPieceScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/ProductCardFront.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/FlippableProductCard.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/productDisplay.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/api/closet.ts

### Changes
- **Change 3** (in app: partly). Evidence: Already built:
- Original price struck through and "% off" in #FAB62A (`colors.accent`) at 13/700: ProductCardFront.tsx:160-170, styles at lines 278-280.
- Price 30/600, letter spacing -0.8.

What is missing:
- The rating row is left out on purpose (comment at ProductCardFront.tsx:35).
- The CLOSET query (api/closet.ts:11-57) does not select `product.rating`.
- `CardProduct` (productDisplay.ts:16-28) has no rating field.
  - Build: 1. Add `rating { average count }` to the product selection in the CLOSET query, and to the other card queries (feed, liked, bag; shared with other groups). Then run codegen.
2. Add `rating?: { average: number; count: number } | null` to `CardProduct`.
3. In ProductCardFront's right-hand price column, add a rating row above the MRP row. Right-aligned, row layout, gap 5, height 16:
   - average, 1 decimal ("4.5"): 13/600 white
   - golden star: 14x14, filled #FAB62A (Ionicons `star`)
   - "|": 13/400 white at 55% opacity
   - "2.3k reviews": 13/500 white. Compact count with plurals: "1 review", "12 reviews", "2.3k reviews".
4. Hide the row when rating is null or count is 0.
5. Column spacing: rating row; MRP row 6 below ("₹1,499" 13/400 white at 70%, struck; then gap 6; "33% off" 13/700 #FAB62A); price 30/600, line height 30, letter spacing -0.8, about 5 below.
6. Add an accessibility label, e.g. "Rated 4.5 from 2,300 reviews".
- **Change 4** (in app: no). Evidence: app.config.ts:77 sets `userInterfaceStyle: 'light'`.
  - Build: Phase C. Dark S-25:
- Background #0E0B09; closet name #FFFCE3.
- The card itself is unchanged (photo, #111111 base, white text).
- Remove: fill #1A1512, border #4A3F37, label and icon #FFFCE3.
- Add to bag: fill #FAB62A, label and icon #17120E.
- Tab bar #17120E with top line #2E2622. Discover S tile #241D19. Bag badge #FAB62A with a #17120E ring.

### Other differences
- [major] Tab bar — design: S-25 shows the 5-tab bar (72 high, Closets active as a filled navy bookmark, bag badge "3") — app: The route closets/[id]/piece/[productId] is a stack screen outside (tabs), so there is no tab bar. Note that S-24 in the design has no tab bar either.
- [major] Card photo area — design: Card base #111111. The photo covers only the top 475 of the 624 height. A 101-high fade (#111111, 0 to 100%) starts 100 above the photo's bottom edge (card-y 375). The info area sits on near-black, with an extra shade from card-y 397 (black at 0 / 50% / 84%, stops 0 / 0.45 / 1). — app: The photo fills the whole card (absoluteFill), with one gradient over the bottom (ProductCardFront `fade`, line 229, paddingTop 90).
- [major] Brand line on the card — design: No brand line: only the name, 17/500, line height 1.25, white, 2 lines, max width 167 — app: Uppercase brand 12/700, tracking 1.2, above the title (line 154)
- [major] Size guide link — design: "Size guide" 13/600 white, underlined, right-aligned on the sizes row → S-13 — app: Left out (ProductCardFront.tsx:35)
- [major] Where Add to bag leads — design: Add to bag → S-28 My Bag — app: Shows a toast with the result and stays (ClosetPieceScreen.tsx:52-66)
- [minor] Photo segments — design: White: current at 90%, others at 30%. 3 high, radius 2, gap 4, 10 from the top, 14 from the sides. — app: Dark: rgba(17,17,17,0.75) current, 0.16 others (lines 206-207)
- [minor] Share and details icons — design: White. Share: filled arrow 26 in a 44 box at card (10,22). Details: (i) 28, stroke 1.6, in a 44 box at top 20, right 10. — app: #111111 (`colors.textPrimary`) (lines 93, 102). Share box sits at top 20.
- [minor] Header — design: Back: 40 box at (8,16), chevron 24. Closet name at x46 y22, 18/600 #111111. — app: Bar 60 high, paddingTop 8; back 44; name 17/600
- [minor] Action buttons — design: Two 174x46 buttons, gap 10, radius 12, 15 below the card. Icon 18 (stroke 1.8), icon-to-label gap 8, label 16/600. Remove: white with 1px #C7C7CC border. Add to bag: #143A5E. — app: minHeight 48, radius 14, icon 20, gap 6, label 15/600, paddingTop 14 (lines 203-217)
- [minor] Card size — design: Fixed at x16 y72, 358x624 — app: `flex: 1` between the bar and the buttons

### Specs

S-25 Piece in a closet, light. 390x844, background #FFFFFF.

HEADER
- Back: 40x40 at (8,16), chevron-left 24, stroke 2, #111111. → back.
- Closet name at x46 y22: 18/600, line height 1.2, #111111.

CARD (positions below are relative to the card)
- At x16 y72, 358x624, radius 22, shadow 0 10 28 #111111 at 12%. Base #111111; placeholder #EDEDF0 before the photo loads.
- Photo: top 0 to 475, full width, cover.
- Fade: y375, 101 high, linear top to bottom, #111111 from 0% to 100%.
- Shade: y397 to 624, linear black at 0 / 0.5 / 0.84 (stops 0 / 0.45 / 1).
- Segments: y10, x14 to 344, 4 bars of 79.5x3, radius 2, gap 4. Current #FFFFFF at 90%, others at 30%.
- Share: 44 box at (10,22), filled arrow 26 white.
- Details (i): 44 box at (304,20), icon 28, stroke 1.6, white. → S-12.
- Sizes row: y490, x18, row layout, gap 6. → S-14.
  - Chip: min 34x30, radius 15, 1px inner border #FFFFFF at 75%, transparent fill, label 12/500 white.
  - Sold-out chip: 45% opacity, padding 0 10, label 12/600, struck through.
- "Size guide": 13/600 white, underlined, right edge at x340 (inset 18), y497. → S-13.
- Right column, all right-aligned to x340:
  - Rating row, y535, h16, gap 5: "4.5" 13/600 white; star 14 #FAB62A; "|" 13/400 white at 55%; "2.3k reviews" 13/500 white.
  - MRP row, y556, gap 6: "₹1,499" 13/400 white at 70%, struck; "33% off" 13/700 #FAB62A.
  - Price, y576: "₹999" 30/600, line height 1, letter spacing -0.8, white.
- Name: x18, y564, width 167, "Denim Boyfriend Shorts" 17/500, line height 1.25, white, up to 2 lines. No brand line.
- 18 padding at the bottom and sides.

BUTTONS (y711)
- Remove (x16) and Add to bag (x200), each 174x46, radius 12, centred content, gap 8.
- Remove: fill #FFFFFF, 1px inner border #C7C7CC. X icon 18, stroke 1.8, #111111. "Remove" 16/600 #111111. → back. Owners and editors only.
- Add to bag: fill #143A5E. Bag icon 18, stroke 1.8, white. "Add to bag" 16/600 white. → S-28.

TAB BAR (y772)
- 390x72, white, 1px top line #EFEFF2.
- 5 tabs, 52x48 hit boxes at x21/95/169/243/317, y778:
  - Discover: black 30x30 tile, radius 5, white S logo
  - Closets: filled bookmark 26, #143A5E (active)
  - Stores: search icon 26, #111111
  - Liked: heart 26, stroke 1.6, #111111
  - Bag: bag 26, plus badge 18 circle #FAB62A with a 1.5 white ring, "3" 10/600 #143A5E, at (347,782)

FLOW
Back → back; (i) → S-12; size → S-14; Size guide → S-13; Remove → back; Add to bag → S-28; tabs → Discover / Closets / Stores / Liked / Bag.

DARK
Background #0E0B09, closet name #FFFCE3, Remove #1A1512 with #4A3F37 border and #FFFCE3 label, Add to bag #FAB62A with #17120E label, tab bar #17120E, line #2E2622.

### Core API
- Closet piece with prices and stock — yes — `Query.closet(id)` → entries.product: `Product { images variants { id size pricePaise mrpPaise inStock } minPricePaise buyable externalUrl shareUrl }`
- Rating and review count on the card (change 3) — yes — `Product.rating: Rating` (nullable), where `type Rating { average: Float! count: Int! }`. Not yet selected in app-expo queries.
- Size guide (S-13) — yes — `Product.sizeChart: SizeChart`
- Remove from closet / add a size to the bag — yes — `closetRemoveItem(closetId, productId): Closet!`; `cartAdd(variantId: UUID!, quantity: Int!): Cart!`

### Risks
- ProductCardFront is shared by Discover (S-10/S-11/S-14), Liked (S-19), the bag card (S-30) and others (S-39). Coordinate the rating row, the photo/base layout, the brand-line removal and white icons with the deck-card group, so the card is not restyled twice.
- Showing the tab bar here means moving /closets/[id] and its piece and share pages inside the (tabs) closets tab, as a nested stack. That touches RequireAccount, deep links (/c/[token] → /closets/[id]) and dismissTo('/closets'). It is also inconsistent with S-24, which has no tab bar. Ask the user.
- The app's tab bar has 6 tabs (including Profile; (tabs)/_layout.tsx). The design shows 5. This belongs to the tab-bar group.
- The "2.3k" compact count needs a formatter and i18n plurals.
- "Go to bag after Add to bag" (S-28) changes today's toast behaviour. Confirm the flow.

## S-26 · Share closet — needs-changes

**Route:** /closets/[id]/share

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/closets/[id]/share.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/screens/ClosetShareScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/i18n/en.json

### Changes
- **Change 4** (in app: no). Evidence: app.config.ts:77 sets `userInterfaceStyle: 'light'`.
  - Build: Phase C. Dark S-26:
- Background and mosaic #0E0B09; title, "Shop together!", "3 people" and names #FFFCE3.
- Body #D9CFC2; help text and "(you)" #B5AA9C.
- Button #FAB62A, label and icon #17120E.
- Avatars #FAB62A with a #0E0B09 ring, initials #17120E.
- Pills (Owner and Editor alike) #241D19, text #FFFCE3.
- Dividers #2E2622; Turn off link #FFB08A.

### Other differences
- [major] Edit / View choice — design: No "People who join can" label and no segmented control: one invite link. The body describes edit rights. — app: Label plus an Edit/View radio group (ClosetShareScreen.tsx:124-146), and two body texts. Decide with the user whether to drop it (always EDITOR) or keep it.
- [major] Body copy — design: "Anyone with this link can join **Diwali looks**, see its items and add their own. They see your first name." 15/400, line height 1.4, #4A4A50, closet name at 700, centred, 320 wide. — app: "Anyone with this link can join {{name}} and add and delete items. They see your first name." 14, line height 20, no bold, maxWidth 320 (en.json:767)
- [minor] Your own row — design: Name 16/400 #111111, then "(you)" as a separate 16/400 #6B6B72 text — app: One string "{{name}} (you)" 15/400 #111111 (en.json:778, lines 171-173)
- [minor] Cover mosaic — design: 120x120, radius 14, 4 tiles of 58.5, gap 3, centred at y80 — app: 96x96, radius 12, tiles 46.5 (lines 242-252)
- [minor] Title — design: "Share closet" 24/700, letter spacing -0.4, at x56 y22; back box 40 at (8,18) — app: Text `title` 24/600; back 48
- [minor] People heading — design: "3 people" 18/700 #111111 at y440 — app: 19/600, marginTop 8
- [minor] Person rows — design: Avatar 36, #143A5E with a 1.5 white inner ring, initials 15/600 (two letters). Name at x62 (gap 10). Rows every 57. A 1px #EFEFF2 divider 12 below each avatar, after the last row too. — app: Avatar 40, one letter 13/600. Viewer avatar uses the accent colour. Name 15. minHeight 50, padding 6, border #ECECEF.
- [minor] Role pills — design: h22, radius 11, padding 0 9, text 13/600. Owner: #E7EFF6 with #143A5E text. Editor: #F2F2F4 with #111111 text. No Viewer pill shown. — app: padding 3/10, radius 999, text 12/600. Owner: #EEF2F6 / #103C64. Editor: #F2F2F4 / #4A4A50. Viewer: #FFF4CC / #7A451E with eye icon.
- [minor] Turn off link — design: "Turn off this link" 15/600 #A63A0A, centred, 21 below the last divider — app: "Turn off invite links" (copy decided by the user on 2026-12-20; keep it) 14/600 #A33A06, minHeight 44
- [minor] Share button and spacing — design: Button 54 high, radius 12, paper-plane 18 plus "Share invite link" 16/600, gap 8. Spacing: mosaic→heading 16, heading→body 9, body→button 13, button→help 8, help→people 11. Help text 13/400, line height 1.4, #6B6B72, 340 wide. — app: Button 52, label 15/600, icon paper-plane-outline. Uniform gap 14.

### Specs

S-26 Share closet, light. 390x844, background #FFFFFF.

HEADER
- Back: 40x40 at (8,18), chevron 24, stroke 2, #111111. → back.
- "Share closet" at x56 y22: 24/700, line height 1.2, letter spacing -0.4, #111111.

COVER AND HEADING
- Mosaic: 120x120 at x135 y80, radius 14, white behind. Four 58.5x58.5 photo tiles, gap 3.
- "Shop together!" centred at y216: 24/700, line height 1.2, #111111.
- Body centred at y254, 320 wide (x35): 15/400, line height 1.4, #4A4A50. "Anyone with this link can join <closet name in 700>, see its items and add their own. They see your first name."

SHARE
- Button at x16 y330, 358x54, #143A5E, radius 12, centred row with gap 8. Paper-plane icon 18 white, then "Share invite link" 16/600 white.
- Help centred at y392, 340 wide: 13/400, line height 1.4, #6B6B72, "Opens your phone's share menu: WhatsApp, Instagram or copy link."

PEOPLE
- "3 people" at x16 y440: 18/700 #111111.
- Rows: avatars at y478, 535, 592 (rows every 57).
  - Avatar: 36 circle at x16, #143A5E, 1.5 inner white ring, initials 15/600 white centred.
  - Name at x62: 16/400 #111111. For yourself, "(you)" follows as 16/400 #6B6B72, about 9 after the name.
  - Pill vertically centred, right edge x374: h22, radius 11, padding 0 9, 13/600. Owner: #E7EFF6 with #143A5E text. Editor: #F2F2F4 with #111111 text.
  - Divider: 1px #EFEFF2 from x16 to 374, 12 below each avatar (y526, 583, 640). The next avatar starts 8 below.
- "Turn off this link" centred at y662: 15/600 #A63A0A. Owner only. The app copy "Turn off invite links" stays, by the user's decision.

FLOW
Back → back.

DARK
- Background #0E0B09; headings and names #FFFCE3.
- Body #D9CFC2; help and "(you)" #B5AA9C.
- Button #FAB62A with #17120E label and icon.
- Avatars #FAB62A with a #0E0B09 ring, initials #17120E.
- Pills #241D19 with #FFFCE3 text. Dividers #2E2622. Turn off #FFB08A.

### Core API
- Make an invite link — yes — `closetInvite(closetId: UUID!, role: ClosetInviteRole! = EDITOR): String!` (token), combined with `publicConfig.webBaseUrl` as `<web>/c/<token>`
- Turn off the link — yes — `closetInviteRevoke(closetId: UUID!): Boolean!` (turns off every live link)
- Members with roles — yes — `Closet.members: [ClosetMember!]!`, where `ClosetMember { id firstName role: ClosetRole }`
- Two-letter initials — partly — firstName only
- Mosaic photos — yes — Taken from `Closet.entries.product.images` via the existing coverPhotos()

### Risks
- Dropping Edit/View removes the VIEWER invite path built and tested in P4b (ClosetShareScreen.test.tsx), and viewers' pills. Get the user's decision. If it is kept, the design has no spec for it.
- The body copy must stay true to the role: the design's "add their own" applies only to EDITOR invites.
- "Turn off this link" vs "Turn off invite links": the user chose the app's wording on 2026-12-20. Do not revert it.

## S-27 · Join a closet — needs-changes

**Route:** /c/[token]

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/c/[token].tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/screens/ClosetJoinScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/closets/api/join.ts

### Changes
- **Change 4** (in app: no). Evidence: app.config.ts:77 sets `userInterfaceStyle: 'light'`.
  - Build: Phase C. Dark S-27:
- Background and mosaic #0E0B09.
- "Priya invited you!", the closet name and "Not now" #FFFCE3.
- Meta and body #D9CFC2.
- Inviter avatar #FAB62A with a #0E0B09 ring, initials #17120E.
- Join closet #FAB62A with #17120E label.

### Other differences
- [major] Members' faces in the meta row — design: A row of three 22px avatars (9/600 initials, #143A5E, 1.5 white ring) before "8 items · 3 people". In the file these are placed off-canvas (x -63), so they do not render, and the meta text sits off centre (x162.5). — app: Left out on purpose in P4b: the invite preview has no member list. Keep it that way, with the meta line centred.
- [minor] Close and Not now destination — design: Close → S-22 My Closets; Not now → S-22 — app: `onClose`: goes back, or `router.replace('/')` (Discover) when nothing is underneath (src/app/c/[token].tsx)
- [minor] Inviter avatar — design: 54 circle, #143A5E, 3px inner white ring, two-letter initials "PM" 17/600. Right edge 9 and bottom edge 12 past the mosaic's corner. — app: 56, 2px ring, one letter, 18/600, right -10 / bottom -10
- [minor] Mosaic radius — design: 18 (200x200, tiles 98.5, gap 3) — app: 20
- [minor] Type sizes — design: "Priya invited you!" 24/700, no tracking. Name 28/700, letter spacing -0.4. Meta 15/400 #4A4A50. Body 15/400, line height 1.4, 310 wide. Not now 15/600. — app: 26/700 with -0.5; name 30/600 with -0.4; meta 14; body 14, line height 20, maxWidth 300; Not now 14/600
- [minor] Vertical layout — design: Mosaic top y168. Invited line 30 below the mosaic (18 below the avatar). Name 9 below. Meta 14 below. Body 16 below. Join at y708; Not now at y786, 24 below the button. — app: Content centred with gap 10, invited line marginTop 16, button stack gap 10, paddingBottom 28
- [minor] Join button — design: 54 high, radius 12, 16/600 — app: Button primary: 52, 15/600

### Specs

S-27 Join a closet, light. 390x844, background #FFFFFF.

CLOSE
- 40x40 at (8,18), X icon 24, stroke 2, #111111. → S-22.

COVER
- Mosaic: 200x200 at x95 y168, radius 18, white behind. Four 98.5x98.5 photo tiles, gap 3. An empty tile in the app shows #F2F2F4 with a photo icon.
- Inviter avatar: 54x54 circle at (250,326), so it overhangs the mosaic's bottom-right by 9 to the right and 12 down. Fill #143A5E, 3px inner white ring, initials 17/600 white centred.

TEXT (all centred)
- y398: "Priya invited you!" 24/700, line height 1.2, #111111.
- y436: closet name "Diwali looks" 28/700, letter spacing -0.4, #111111.
- y484 (row height 22): "8 items · 3 people" 15/400 #4A4A50. Faces omitted (see differences).
- y522, 310 wide (x40): "Join to see the closet, add pieces you love and shop them together. Members see your first name." 15/400, line height 1.4, #4A4A50.

BUTTONS
- Join closet at x16 y708, 358x54, #143A5E, radius 12, label 16/600 white. → S-24.
- "Not now" centred at y786: 15/600 #111111, 44 min touch height. → S-22.

DARK
- Background #0E0B09; headings and Not now #FFFCE3.
- Meta and body #D9CFC2.
- Avatar #FAB62A with a #0E0B09 ring, initials #17120E.
- Join #FAB62A with #17120E label.

### Core API
- Invite preview without signing in — yes — `closetInvitePreview(token: String!): ClosetInvitePreview`, where `ClosetInvitePreview { closetName itemCount previews: [String!]! inviterFirstName memberCount role }`
- Join — yes — `closetJoin(token: String!): Closet!`
- Members' faces and two-letter inviter initials — no — The preview has only `inviterFirstName` and `memberCount`; there is no member list and no last name.

### Risks
- The faces row in the design file is broken (laid out off-canvas) and Core has no data for it. Keep it out, and tell the user it is missing on purpose.
- Sending Close and Not now to My Closets: a guest opening the link would land on the closets account gate. Keep '/' for guests, or use '/closets' only for signed-in people.
- Joining as a guest still goes through sign-up ("Join Shazlo to join this closet"). The design shows only the signed-in state.

## Verifier corrections (104 claims confirmed)

- **S-25** [wrong] Risk: "The app's tab bar has 6 tabs (including Profile; (tabs)/_layout.tsx). The design shows 5. This belongs to the tab-bar group."
  - Corrected: The visible tab bar already has 5 tabs (Discover, Closets, Stores, Liked, Bag), the same as the design. Profile is a hidden route reached from the Discover header, not a tab. There is no tab-count gap to give to the tab-bar group.
  - Evidence: app-expo/src/app/(tabs)/_layout.tsx:78-82: `{/* Not a tab: reached from the Discover header ... */}` and `<Tabs.Screen name="profile" options={{ ..., tabBarButton: () => null, tabBarItemStyle: { display: 'none' } }} />`. Penpot S-25 Tab bar: Discover → S-10, Closets → S-22, Stores → S-38, Liked → S-20, Bag → S-28.
- **S-25** [wrong] Findings and risk: the S-25 card's photo-over-#111111-base, white photo segments and white icons should be coordinated with the deck-card group ("Coordinate the rating row, the photo/base layout, the brand-line removal and white icons with the deck-card group, so the card is not restyled twice").
  - Corrected: These are not changes to the shared card. The deck card (S-10) has a full-height photo, no #111111 base, #111111 segments and #111111 icons, which is what ProductCardFront draws today. The short photo on a #111111 base appears only on S-25 and S-30, so in ProductCardFront it must be an opt-in variant (a prop for ClosetPieceScreen and BagCardScreen), not a global restyle. White segments and white Share/(i) icons appear only on S-25: S-30 has the base but keeps #111111 segments and icons, so white is probably for contrast on that dark denim photo. It should be an open question, not something to build. Only the rating row and dropping the brand line are common to every card screen: the S-10 card has no brand text either.
  - Evidence: Penpot 01 · App: the S-10 'Swipe card · Mid Rise Barrel Jeans' children are a photo at 0..662 (no 'Card base'), segments #111111@0.75 and @0.16, Share and (i) paths #111111, and no brand text (texts: sizes, 'Size guide', name, '4.6', '|', '4k reviews', prices). The S-30 card has 'Card base' 0..624, photo 0..475 and 'Photo fade' at 375, but segments #111111@0.75/0.16 and icons #111111. The S-25 card has segments #ffffff@0.9/0.3. App: ProductCardFront.tsx:56-64 (absoluteFill photo), 206-207 (dark segments), 93 and 102 (#111111 icons).
- **S-25** [wrong] Risk: "ProductCardFront is shared by Discover (S-10/S-11/S-14), Liked (S-19), the bag card (S-30) and others (S-39)."
  - Corrected: S-19 is 'S-19 · Offline', not Liked. Liked is S-20 'Liked Stuff', a grid. The app's Liked card (LikedCardScreen.tsx) also uses the shared card. The card's users are SwipeDeck (S-10/S-11/S-14/S-19/S-39), LikedCardScreen, BagCardScreen (S-30) and ClosetPieceScreen (S-25).
  - Evidence: The Penpot page '01 · App' board list includes 'S-19 · Offline' and 'S-20 · Liked Stuff'. grep for FlippableProductCard|ProductCardFront finds src/features/cart/screens/BagCardScreen.tsx, closets/screens/ClosetPieceScreen.tsx, feed/components/SwipeDeck.tsx and liked/screens/LikedCardScreen.tsx.
- **S-24** [missed] Change 9 build step 5: after adding, go to the bag with `router.dismissTo('/cart')`, dismissing the closet (and S-25 Add to bag → S-28). Risk: tests 'Select all and Clear around lines 162 and 185' need updating.
  - Corrected: Feature screens never use the router: routes pass callbacks in. Going to the bag needs a new callback prop (for example onAddedToBag) on ClosetDetailScreen and on ClosetPieceScreen. Each route file then wires it with router.dismissTo('/cart'), which dismisses the closet. The tests that must change are the toast assertions, not a Clear test: lines 162 and 185 only press Select all, and no test presses Clear.
  - Evidence: architecture.md:160-162 (rule 1: app = route files only; rule 3: features import session/infrastructure/ui/lib only). No file under src/features imports expo-router. ClosetDetailScreenProps (ClosetDetailScreen.tsx:16-25) and ClosetPieceScreenProps (ClosetPieceScreen.tsx:12-20) have no bag callback. The routes are src/app/closets/[id].tsx:14-24 and src/app/closets/[id]/piece/[productId].tsx:57-63. ClosetDetailScreen.test.tsx:149, 172 and 189 assert 'Added 1 to your bag', 'Added 2 to your bag' and the partial-failure toast. No 'Clear' press is in the file.
- **S-24** [wrong] Change 9 build step 6 and risk: "When the sizes picked cost more, update the total in the sheet's button too."
  - Corrected: The Pick sizes sheet's button shows no total today, only a count. Showing a total there means a new string and a new prop (a total in paise, taken from the variants picked). The existing `total` prop is the number of pieces, not money.
  - Evidence: en.json:719-720 `"add_one": "Add {{count}} to bag"` under closetDetail.sizes. SizesSheet.tsx:11-12 `/** How many pieces go in the bag in all ... */ total: number;`. ClosetDetailScreen.tsx:330 passes `total={chosenPieces.length}`.
- **S-24** [wrong] Change 9 evidence: "The selected ring is drawn inside the photo (`imageChosen`, line 524 area: borderWidth 2, radius 8)."
  - Corrected: imageChosen is at ClosetDetailScreen.tsx:493. Line 524 is checkBoxOn. The rest of the claim (a 2px border inside the 8-radius photo frame) is right.
  - Evidence: ClosetDetailScreen.tsx:493 `imageChosen: { borderWidth: 2, borderColor: colors.brand },`; :524 `checkBoxOn: {...}`; :381 applies imageChosen to the photo Pressable.
- **all (shared UI)** [missed] Primary button: "App `Button` primary: 52 high, radius 12, 15/600 (`Button.tsx:40-46`). This is a global decision."
  - Corrected: Button already has a `size="large"` option: 54 high with a 16/600 label (buttonMedium). It is used on Help, How it works and Seen all. It differs from the design's 54/12/16/600 only in its 14 corner radius. The decision is about the radius, or about making large the default, not about building a new button.
  - Evidence: Button.tsx:24-27 ("`large`: 54dp, 14dp corners and a 16dp label"), :72 LARGE_HEIGHT = 54, :91-92 (radius radii.lg when large), :101 (variant buttonMedium). typography.ts:53 buttonMedium 16/600. radii.ts lg: 14. Users: HelpScreen.tsx:69, HowItWorksScreen.tsx:60, SeenAll.tsx:33.
- **S-24** [unsupported] Risk: "for large ones consider @shopify/flash-list's masonry. That is a new native dependency: install with expo install and check SDK 58 compatibility."
  - Corrected: Expo SDK 58 pins FlashList 2.x. FlashList v2 has no native module (it needs the New Architecture), and masonry is a `masonry` prop on FlashList. Adding it is a JavaScript dependency installed with expo install. It needs no new development build and no separate SDK compatibility check.
  - Evidence: app-expo/node_modules/expo/bundledNativeModules.json:123 `"@shopify/flash-list": "~2.3.2"`. FlashList is not yet in package.json.
- **S-24** [missed] "Core has gained closetRename and closetDelete (#131). The P4b More menu offers only Leave. The design does not show what the menu contains."
  - Corrected: The user already decided this: a closet offers only Leave until Core has rename and delete. Core now has both, so adding Rename and Delete to More options is due under that decision. It is not an open design question. The app has no operations for them yet.
  - Evidence: app-expo/docs/p4b-report.md:37 "A closet offers Leave only until Core has rename and delete." and :67 "Rename, delete and cover photos for a closet wait for Core." shazlo-server/schema.graphql:283-284 `closetRename(closetId: UUID!, name: String!): Closet!`, `closetDelete(closetId: UUID!): Boolean!`. ClosetDetailScreen.tsx:174-179 (More shows only Leave). grep closetRename|closetDelete in app-expo/src finds nothing.
- **S-25** [missed] coreApi "Size guide (S-13): available yes, `Product.sizeChart: SizeChart`". The Size guide link is to be added to the card.
  - Corrected: Core has the data, but the link depends on a screen app-expo does not have. There is no size-guide route and no app query selects sizeChart, so the S-25 Size guide link has to wait for, or be built with, the phase-B S-13 Size guide screen.
  - Evidence: schema.graphql:397 `sizeChart: SizeChart`. grep -rln 'sizeChart|SizeChart|size-guide|sizeGuide' app-expo/src finds nothing. src/app has no size-guide route (it has about, addresses, bag, c, checkout, closets, diagnostics, help, liked, orders, p, product, settings). ProductCardFront.tsx:35 says "its screen comes later".
