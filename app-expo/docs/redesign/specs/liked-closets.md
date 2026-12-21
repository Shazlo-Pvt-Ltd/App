# liked-closets

## Group findings

GROUP S-20 to S-23 (Liked and My Closets). Light boards are on page "01 · App" (S-20 b52a743b-8e21-8095-8009-1939f53fc570, S-21 …193a29e5e8c7, S-22 …193a4f445757, S-23 …193a905249ef). Dark boards are on page "02 · Dark mode" (S-20 …19440ec6eae7, S-21 …194431c48afd, S-22 …19444dd788df, S-23 …1944784f81b6). Boards have no status bar, so every y below is measured from the board top. Treat it as the offset under the safe-area inset.

HOW THE STAGGER WORKS (change 10). It uses fixed heights by position. Image aspect ratios are not used, so Core does not need to change.
- Evidence: each Penpot image fill was cropped to exactly the shape of its tile. A 173x250 photo holds a 139x201 image and a 173x196 photo holds a 150x170 image. One closet cover (Diwali looks) splits its rows 131.7 / 101.3 with two photos side by side in each row, and no product aspect ratio could produce that.
- Core's `type ProductImage { url: String! angle: String! position: Int! }` has no width or height. If the team later wants true aspect-driven masonry, Core must add `width` and `height` to ProductImage, or the client must measure each image on load (the layout jumps while it does).
- Column rule: both screens use two columns, each 173 wide at a 390 screen: colW = (screenW − 16·2 − 12) / 2. Columns are 12 apart. Item i goes to column i % 2 (even = left, odd = right). Do not use shortest-column placement: S-22 puts "Wedding guest" (index 2) on the left even though the left column is taller (294 vs 231). S-20 fits either rule.
- Liked (S-20): photo height = colW × [1.133, 1.445, 1.329][i % 3]. At colW 173 that is 196 / 250 / 230. Cards stack 12 apart within a column.
- My Closets (S-22): cover height H = colW × [1.364, 1.000, 1.133, 1.387][i % 4]. At 173 that is 236 / 173 / 196 / 240.
  - Each cover is a 2x2 grid of tiles (colW − 3) / 2 wide (85), with a 3 gap both ways.
  - Top-row height = (H − 3) × [0.565, 0.5, 0.5, 0.435][i % 4]; bottom row = H − 3 − top. At 173 the rows are 131.7/101.3, 85/85, 96.5/96.5, 103/134.
  - Cards stack 20 apart within a column. Text sits below the cover, never over it.

SHARED BUILD
- Make one `StaggeredColumns` pattern in app-expo/src/ui/patterns. It takes items, a height-by-index function, a column gap, a row gap, `onEndReached` and `testID`.
- Heights are known from the index, so nothing needs measuring. A ScrollView holding two column Views is enough: Liked pages are 50 items and closets are capped at 50. Fire `onEndReached` from onScroll near the bottom.
- `@shopify/flash-list` v2 `masonry` is an option, but it is a new dependency (install with `npx expo install`), and its placement rule must be checked against the parity rule above.
- FlatList `numColumns` cannot do this. Both screens use it today: LikedScreen.tsx:125-147 and ClosetsScreen.tsx:74-81.

TOKENS (light). Every colour already exists in app-expo/src/ui/tokens/colors.ts:
- surfaceSoft #F5F5F7 (Liked page), background #FFFFFF (cards and covers)
- textPrimary #111111, textTertiary #6B6B72, textSecondary #4A4A50
- borderButton #C7C7CC (circle buttons, New closet, field)
- sheetHandle #D1D1D6 (chip border, grabber), surface #F2F2F4 (empty-state circle)
- brand #143A5E (avatars, primary buttons, selected tab icon), tabBorder #EFEFF2, accent #FAB62A (badge)
- Only new value: the S-23 scrim #000000 at 0.45.
- Shared tab bar: the selected tab icon is filled #143A5E in the design and #111111 in the app (app-expo/src/app/(tabs)/_layout.tsx:24-27). The bar is 72 high in the design and 74 in the app.

DARK (change 4, phase C), seen on page 02 for this group:
- page #0E0B09; Liked card and sheet #1A1512; empty-state circle #241D19; tab bar #17120E with a #2E2622 top line
- primary text and icons #FFFCE3; secondary text #B5AA9C (empty-state body #D9CFC2)
- borders (circles, New closet, field, chips) #4A3F37; grabber #4A3F37
- primary buttons (Start swiping, Create closet) amber #FAB62A with #17120E labels
- avatars #FAB62A with a #0E0B09 ring and #17120E initials
- scrim #000000 at 0.6
- app-expo has no dark palette: colors.ts is a single `as const` light object.

CORE
- Nothing new is needed for these four screens.
- `Closet` still has no cover field. The `Closet.previews` asked for in P4b is not in schema.graphql; only `ClosetInvitePreview.previews` exists. Covers keep coming from `items { images }`.
- `closetRename` and `closetDelete` now exist in the schema (commit d9a18c5). They are not used on these screens.

PENPOT ACCESS: the plugin tab had stopped responding. I brought the Brave window to the front so it would reconnect. I changed nothing in the design.

## S-20 · Liked Stuff — needs-changes

**Route:** /(tabs)/liked (tab 'liked'); photo opens /liked/[id]

**Files:** app-expo/src/app/(tabs)/liked.tsx, app-expo/src/features/liked/screens/LikedScreen.tsx, app-expo/src/features/liked/components/LikedItem.tsx, app-expo/src/features/liked/api/liked.ts, app-expo/src/features/closets/hooks/useSaveToCloset.tsx, app-expo/src/features/cart/hooks/useAddToBag.ts, app-expo/src/ui/patterns/productDisplay.ts, app-expo/src/features/liked/__tests__/LikedScreen.test.tsx

### Changes
- **Change 10** (in app: no). Evidence: LikedScreen.tsx:125-147 draws a FlatList with numColumns={2}: uniform rows 18 apart, column gap 12, and an empty filler cell for an odd count. LikedItem.tsx:111 gives every photo the same aspectRatio 4/5. LikedItem.tsx:25-26 and p4b-report.md:64 say the closet button was not built. LikedItem.tsx:93-100: the bag icon only opens the card (onOpen).
  - Build: 1. Replace the FlatList with the shared StaggeredColumns. Keep testID 'liked-list' and onEndReached → state.loadMore. Columns: colW = (W−44)/2, 12 apart; item i in column i%2; cards 12 apart vertically; grid padded 16 left/right and starts 22 below the title.
2. Rebuild LikedItem as a white card (#FFFFFF, radius 16 on all corners, overflow hidden, no border or shadow) on a #F5F5F7 page:
   - Photo: full width, height colW×[1.133,1.445,1.329][i%3], contentFit cover, no own radius.
   - Body padded 12 left/right. Brand line (brandLine()) at photo+10: 15/600, lh 18, #111111, 1 line.
   - Remove X: 36x36 tap box, its right edge 2 from the card edge, top at photo+2. Icon 18 (Ionicons 'close' 18), #111111, no background. Keep likeRemove and the dimmed 'removing' state.
   - Title 3 below the brand: 14/400, lh 18.9, #6B6B72, numberOfLines 2.
   - Price 4 below the title: 16/600, lh 20, #111111. Show formatPaise(priceLine(product,null).pricePaise) only.
   - Action row 10 below the price, at x12: two 36x36 circles (radius 18, transparent, 1px #C7C7CC border), 8 apart. Icons 18, #111111: 'bookmark-outline' = Add to closet, 'bag-outline' = Add to bag.
   - 12 bottom padding.
3. Add the onAddToCloset and onAddToBag props to LikedScreen and wire them in the route, as app/liked/[id].tsx does: useSaveToCloset().ask plus its sheet, and useAddToBag(). Act on bagActionFor(product,null):
   - 'add' → cartAdd, then go to /cart or show 'Added to bag' (decide which).
   - 'pick_size' → a size picker (reuse the closets SizesSheet pattern) or open the Liked card as today.
   - 'sold_out' → notice.
   - 'external' → open the URL.
   - Guest → /sign-up.
4. The photo tap keeps opening /liked/[id].
- **Change 4** (in app: no). Evidence: app-expo/src/ui/tokens/colors.ts is a single light palette; there is no scheme switch.
  - Build: Phase C. Dark S-20: page #0E0B09; card #1A1512; brand, price and icons #FFFCE3; product name and count #B5AA9C; circle borders #4A3F37; tab bar #17120E with a #2E2622 line.

### Other differences
- [major] Tile content — design: Brand 15/600 #111 with the X beside it; title 14/400 #6B6B72, 2 lines; one price 16/600; two outlined 36 circles (closet, bag). No size chips, no MRP, no % off. — app: Cross in a 30dp white circle on the photo (LikedItem.tsx:51-60); brand 11/600 uppercase #6B6B72 ls 0.6; title 14/600, 1 line; size chips (68-80); price 14/600 plus struck MRP and % off (82-91); a single 32dp bag icon on the right that opens the card.
- [major] Page and card surface — design: Page #F5F5F7; each item is a white card with 16 corners, its text inside the card under the photo. — app: Page white (colors.background); bare photo with 14 corners; text directly on the page (LikedItem.tsx:109-111).
- [major] Add to closet and Add to bag on the tile — design: Both on every tile. Closet → S-17 Save to closet; bag → S-28 My Bag. — app: No closet button. The bag icon opens the Liked card (LikedItem.tsx:93-100; route (tabs)/liked.tsx:24-30 passes only onOpen).
- [minor] Header spacing — design: Title at y26, x20; grid starts at y84 (22 below the title box); title ls −0.4. — app: paddingTop 22; 8 + 6 between the title and the grid; display variant ls −0.6 (LikedScreen.tsx:177-186).
- [minor] Count text — design: '3 items' 14/400 #6B6B72, right-aligned 20 from the edge. — app: Same text (body 14/19, textTertiary), laid out with space-between and baseline alignment. Matches apart from line height.
- [minor] Selected tab icon — design: Filled heart #143A5E; bar 72 high. — app: Filled heart #111111; bar 74 high ((tabs)/_layout.tsx:19,24-27).

### Specs

S-20 Liked Stuff, 390x844, page #F5F5F7.

HEADER (fixed)
- 'Liked Stuff' at x20 y26: Inter 30/700, lh 1.2 (36), ls −0.4, #111111.
- '3 items' right-aligned, right edge at x370, y40: 14/400, lh 1.2, #6B6B72 (copy keys liked.count / countMore).

GRID (scrolls; viewport y84 to the tab bar)
- x16, width 358. Two columns 173 wide, 12 apart (column 2 at x201). Item i goes to column i%2. Cards stack 12 apart.

CARD
- #FFFFFF, radius 16, clipped, no border or shadow.
- Photo: 173 × [196 | 250 | 230] by i%3 (ratios 1.133 / 1.445 / 1.329 of the width), cover-fit.
- Body padded 12 left/right:
  - Brand at photo+10: 15/600, lh 1.2 (18), #111111.
  - Remove: 36x36 box at x135 (right inset 2), top photo+2. Icon box 18 holding a 9x9 X, stroke 1.8, #111111, transparent background.
  - Product title at photo+31: 14/400, lh 1.35, #6B6B72, width 149, up to 2 lines.
  - Price 4 below the title: 16/600, lh 1.2 (box 20), #111111, e.g. '₹999'.
  - 10 below the price: Add-to-closet circle at x12 and Add-to-bag circle at x56. Each 36x36, radius 18, fill transparent, 1px #C7C7CC inner border. Icons 18: bookmark outline (8.3x12.8, stroke 1.7) and shopping bag outline (10.5x12, stroke 1.7), #111111.
  - 12 bottom padding.
- Card height = photo + 151 (2-line title) or photo + 132 (1-line title).

SAMPLE DATA
- Left column: Denim Boyfriend Shorts / Mns / ₹999 (173x347, photo 196); then at grid y359, Light Blue Striped Trousers / Bonkers Corner / ₹1,299 (photo 230, card 381).
- Right column: Straight Fit Jeans / Mns / ₹1,999 (173x382, photo 250).

TAB BAR
- y772, 72 high, #FFFFFF, 1px #EFEFF2 top line, five 52x48 targets at x21/95/169/243/317.
- Liked selected: filled heart 26 box, #143A5E. Others are 26 outline icons, #111111, stroke 1.6–1.8.
- Bag badge: 18 circle #FAB62A, 1.5 white inner ring, '3' 10/600 #143A5E.

FLOW: Add to closet → S-17 Save to closet; Add to bag → S-28 My Bag; tab bar → Discover, Closets, Stores, Liked, Bag.

NOT IN DESIGN (keep from the app): the 'Saving N likes…' row, the not-kept and remove-failed notices, loading, failed and offline states.

### Core API
- Liked list, paged — yes — Query.likedProducts(cursor: String = null, limit: Int = null): [LikedProduct!]!  (LikedProduct { product: Product! likedAt: DateTime! cursor: String! })
- Remove from liked (X) — yes — Mutation.likeRemove(productId: UUID!): Boolean!
- Add to closet (Save to closet sheet) — yes — Query.closets: [Closet!]!; Mutation.closetAddItem(closetIds: [UUID!]!, productId: UUID!): [Closet!]!; Mutation.closetCreate(name: String!): Closet!
- Add to bag — yes — Mutation.cartAdd(variantId: UUID!, quantity: Int!): Cart!  (size from Product.variants { id size inStock })
- Image dimensions for true aspect masonry (not needed with fixed heights) — no — type ProductImage { url: String! angle: String! position: Int! } has no width or height

### Risks
- Add to bag from a tile: most pieces need a size first. bagActionFor returns 'pick_size' unless a piece has a single unsized variant. The design arrow goes straight to S-28, so the product owner must choose the size step (a sheet, or open the card) and decide between navigating to the bag and showing a notice.
- Guests: closets and the cart need CUSTOMER (architecture.md:90). The two circles must send guests to sign-up, as LikedCardScreen does with onJoin.
- The 36dp circles and the 36dp X are below MIN_TOUCH_TARGET_DP 48 (tokens/spacing.ts). Add hitSlop of about 6.
- Heights and columns come from the index, so removing a like re-flows every later tile. Accept that or animate it with LayoutAnimation.
- Tests: LikedScreen.test.tsx:127 fires 'endReached' on testID 'liked-list', and :91 expects the 'Add {title} to bag' button to open the card. Both change.
- Dropping size chips, MRP and % off from the tile follows the design (change 3 does not list S-20), but sold-out sizes then show only on the card.
- Parity placement can leave one column much longer when title lengths vary a lot. This is acceptable because the design is consistent with parity.

## S-21 · Liked · empty — needs-changes

**Route:** /(tabs)/liked (empty branch)

**Files:** app-expo/src/features/liked/screens/LikedScreen.tsx, app-expo/src/ui/primitives/Button.tsx

### Changes
- **Change 4** (in app: no). Evidence: colors.ts has only the light palette.
  - Build: Phase C. Dark S-21: page #0E0B09; title #FFFCE3; circle #241D19 with a #FFFCE3 heart; body #D9CFC2; Start swiping button #FAB62A with a #17120E label.

### Other differences
- [minor] Header position — design: 'Liked Stuff' at x20 y26, 30/700, ls −0.4. — app: emptyHeader paddingTop 24, paddingHorizontal 16 (LikedScreen.tsx:192).
- [minor] Heart icon — design: Outline heart in a 32 box (path 21.7x20.7), stroke 1.6, #111111, inside an 88 circle #F2F2F4. — app: Ionicons heart-outline 38, colors.textTertiary #6B6B72 (LikedScreen.tsx:88). The circle matches (88, colors.surface).
- [minor] Type — design: Title 24/700, lh 28.8, ls 0. Body 15/400, lh 21, #4A4A50, width 270, centered. — app: Title ls −0.5. Body 14 with lh 19.6, maxWidth 280 (LikedScreen.tsx:203-204).
- [minor] Vertical spacing — design: Circle→title 18, title→body 9, body→button 20. The block is centered on the whole board (circle top y294, button bottom y550). — app: gap 10 plus a 6 icon margin, gap 10, then 10+14 above the button. Centered between the header and the tab bar (LikedScreen.tsx:193-205).
- [minor] Start swiping button — design: 138x50, #143A5E, radius 12, label 15/600 white, padding 21 horizontal. — app: Button size 'compact': 48 high, label 14/600 (buttonSmall), padding 30 (Button.tsx:86-97, 131).

### Specs

S-21 Liked · empty, 390x844, page #FFFFFF (not grey).

- 'Liked Stuff' at x20 y26: 30/700, lh 1.2, ls −0.4, #111111. No count.
- Circle 88x88 at x151 y294, #F2F2F4, radius 44. Outline heart centred in it: 32 box, path 21.7x20.7, stroke 1.6, #111111.
- 'Nothing liked yet!' at y400: 24/700, lh 1.2, #111111, centred.
- 'Swipe right on anything you love and it will wait for you here.' at y438: 15/400, lh 1.4, #4A4A50, width 270 (x60), centred, 2 lines.
- Button 'Start swiping' 138x50 at x126 y500: #143A5E, radius 12, label 15/600 #FFFFFF (padding 21 by 16).
- Tab bar as on S-20, Liked selected (filled heart #143A5E).

FLOW: Start swiping → S-10 Discover · Women (app: router.navigate('/'), (tabs)/liked.tsx:27). Copy matches en.json liked.emptyTitle, emptyBody and startSwiping.

### Core API
- Know the list is empty — yes — Query.likedProducts(cursor: String = null, limit: Int = null): [LikedProduct!]!

### Risks
- The app shows the empty state only when nothing is saving (LikedScreen.tsx:78). Keep that.
- Centring on the whole board versus the area between the header and the tab bar is a few dp off. Low risk.

## S-22 · My Closets — needs-changes

**Route:** /(tabs)/closets (RequireAccount area='closets'); a closet opens /closets/[id]

**Files:** app-expo/src/app/(tabs)/closets.tsx, app-expo/src/features/closets/screens/ClosetsScreen.tsx, app-expo/src/features/closets/domain/closetCard.ts, app-expo/src/features/closets/api/closets.ts, app-expo/src/features/closets/__tests__/ClosetsScreen.test.tsx

### Changes
- **Change 10** (in app: no). Evidence: ClosetsScreen.tsx:38: cover = floor((width − 32 − 12)/2) for every card. :140: the cover View is {width: size, height: size} (square). :130 and :143: every tile is the same square (size−3)/2. :74-81: FlatList numColumns={2} gives row-aligned cards.
  - Build: 1. Replace the FlatList with the shared StaggeredColumns: columns colW wide, 12 apart; closet i in column i%2; cards 20 apart vertically; grid padded 16 left/right; top 14 below the New closet button.
2. Cover: width colW, height H = colW×[1.364,1.0,1.133,1.387][i%4], radius 12, overflow hidden, background #FFFFFF, laid out as two rows of two tiles with 3 gaps.
3. Tiles are (colW−3)/2 wide. Top-row height = (H−3)×[0.565,0.5,0.5,0.435][i%4]; bottom row = H−3−top. Use contentFit cover.
4. Keep coverPhotos() (closetCard.ts:11-17) for which photos go in which tile, filling tiles 1-4 in reading order.
- **Change 4** (in app: no). Evidence: colors.ts has only the light palette.
  - Build: Phase C. Dark S-22: page #0E0B09; title and names #FFFCE3; count and meta #B5AA9C; New closet button #1A1512 with a #4A3F37 border and #FFFCE3 label and icon; cover backing #0E0B09; avatars #FAB62A with a #0E0B09 1.5 ring and #17120E initials; tab bar #17120E.

### Other differences
- [major] Header layout — design: Row 1: 'My Closets' alone at x16 y26. Row 2: '4 closets' on the left (y88), vertically centred with the New closet button on the right (x256 y74, 118x40). — app: Title and count stacked on the left (gap 2), with the button vertically centred beside the whole block. paddingTop 12 (ClosetsScreen.tsx:87-107, 186-196).
- [minor] Header type and button — design: Title ls −0.4. Count 14/400 #6B6B72. Button: white, 1px #C7C7CC, radius 12, '+' icon 16 (stroke 1.8) at 10 from the left, label 14/600 at x+32, 10 right padding. — app: Title ls −0.6. Count 13. Ionicons 'add' 18, label 13/600, paddingHorizontal 12, gap 4 (ClosetsScreen.tsx:195-207).
- [minor] Card text — design: Name 10 below the cover, 16/600, lh 20. Meta row 2 below the name: 14/400 #6B6B72. — app: card gap 6 between all parts; name 15/600; meta 13 (ClosetsScreen.tsx:213-216, 232).
- [minor] Member avatars — design: 22 circles, all #143A5E, 1.5 white inner ring. Each starts 16 after the previous (6 overlap), up to 3. Two-letter initials 9/600 white ('RS', 'PM', 'NK'). Text 6 after the last avatar. — app: 22 circles with a 2 border; the first #103C64 (brandDeep), the rest brand; overlap 5; one initial 10/600 (ClosetsScreen.tsx:156-169, 219-231). Core gives firstName only.
- [minor] Grid top — design: 14 below the button (y128). — app: paddingTop 16 (ClosetsScreen.tsx:211).
- [minor] Selected tab icon — design: Filled bookmark #143A5E. — app: Filled bookmark #111111.

### Specs

S-22 My Closets, 390x844, page #FFFFFF.

HEADER
- 'My Closets' at x16 y26: 30/700, lh 1.2 (36), ls −0.4, #111111.
- '4 closets' at x16 y88: 14/400, lh 1.2, #6B6B72 (closets.count).
- 'New closet' button at x256 y74, 118x40 (right edge x374): #FFFFFF, 1px #C7C7CC inner border, radius 12. Plus icon in a 16 box at +10 (path 9.3x9.3, stroke 1.8, #111111). Label 'New closet' 14/600 #111111 at +32.

GRID
- Starts at x16 y128, width 358. Columns 173 wide, 12 apart (right column at x201). Closet i in column i%2; cards 20 apart vertically.

CARD
- Cover: 173 × H, radius 12, clipped, background #FFFFFF. Tiles 85 wide, 3 gaps.
  - i%4 = 0: H 236, rows 131.7 / 101.3
  - i%4 = 1: H 173, rows 85 / 85
  - i%4 = 2: H 196, rows 96.5 / 96.5
  - i%4 = 3: H 240, rows 103 / 134
- Name 10 below the cover: 16/600, lh 1.2 (20), #111111, 1 line.
- Meta row 2 below the name, 22 high:
  - Shared: up to 3 avatars (22x22, #143A5E, 1.5 #FFFFFF inner ring, at x+0/+16/+32, initials 9/600 #FFFFFF centred), then 6 gap, then text 14/400 #6B6B72, e.g. '8 items · Shared'.
  - Only the owner: lock icon in a 14 box (path 7.6x9.6, stroke 1.8, #6B6B72), 6 gap, then '5 items · Only you'.
- Card height = cover + 10 + 20 + 2 + 22 (+ about 4).

SAMPLE (reading order)
- 0 Diwali looks: left, y128, '8 items · Shared', RS PM NK.
- 1 Office wear: right, y128, '5 items · Only you'.
- 2 Wedding guest: left, y442, '12 items · Shared', RS AJ.
- 3 Weekend: right, y379, '2 items · Only you' (the cover still shows 4 photos).

TAB BAR: as on S-20, Closets selected (filled bookmark #143A5E).

FLOW: New closet → S-23; any closet → S-24 (app: onOpen → /closets/[id], closets.tsx:25).

NOT IN DESIGN (keep from the app): loading, empty, failed and offline states; the 50-closet limit line, with New closet hidden at the limit.

### Core API
- The person's closets with name, count, members and photos for covers — yes — Query.closets: [Closet!]!  (Closet { id name members: [ClosetMember!]! items: [Product!]! entries itemCount: Int! })
- A cover or preview field so every item is not loaded — no — Closet has no previews/cover field; only ClosetInvitePreview.previews: [String!]! exists. The app builds covers from items { images { url position } } (closets.ts:14-37).
- Two-letter member initials as drawn — partly — type ClosetMember { id: UUID! firstName: String! role: ClosetRole! }: first name only, so one letter (closetCard.ts:25-27)

### Risks
- Fewer than 4 pieces: the design always shows 4 photos, even 'Weekend' with '2 items'. The app fills the gaps with grey tiles and an image-outline icon (ClosetsScreen.tsx:144-147). Someone must decide between blanks, repeated photos, or one photo filling the cover.
- Two-letter initials cannot be built from Core data. Keep one letter or ask Core for a last initial.
- Loading every item's images for every closet stays heavy for big closets until Core adds Closet.previews (asked for in P4b, still absent).
- Parity placement can leave columns uneven. The design deliberately uses parity, not shortest-column.
- The header row change moves New closet below the title. Check the 'closets.limit' line placement (ClosetsScreen.tsx:108-112) still reads well.

## S-23 · New closet — needs-changes

**Route:** No route: a Modal sheet over /(tabs)/closets (also opened inside Save to closet)

**Files:** app-expo/src/features/closets/components/NewClosetSheet.tsx, app-expo/src/ui/primitives/TextField.tsx, app-expo/src/ui/primitives/Button.tsx, app-expo/src/features/closets/domain/closetCard.ts, app-expo/src/features/closets/api/closets.ts

### Changes
- **Change 4** (in app: no). Evidence: colors.ts has only the light palette.
  - Build: Phase C. Dark S-23: scrim #000000 at 0.6; sheet #1A1512; grabber #4A3F37; title and label #FFFCE3; field #1A1512 with a #4A3F37 border and #FFFCE3 text; help #B5AA9C; chips #1A1512 with a #4A3F37 border and #FFFCE3 text; Create closet #FAB62A with a #17120E label; Cancel #FFFCE3.

### Other differences
- [minor] Scrim — design: #000000 at 0.45 — app: rgba(17,17,17,0.5) (NewClosetSheet.tsx:135)
- [minor] Sheet shape and grabber — design: Top radius 24. Grabber 40x5, radius 3, #D1D1D6, 10 from the top. Title 15 below the grabber. — app: Radius 20; paddingTop 8; grabber 40x4; gap 16 (NewClosetSheet.tsx:136-145).
- [minor] Title — design: 'New closet' 20/700 #111111 — app: 19/600 (NewClosetSheet.tsx:146)
- [minor] Field — design: Label 'Closet name' 14/600, 5 above the field. Field 358x46, radius 10, 1px #C7C7CC, text 15/400 with 14 inset. Help text 9 below, 14/400 #6B6B72. — app: Shared TextField: label 13/600, gap 6, field 48 high, radius 12, 1px #AEAEB2 (borderControl), text 14; hint caption 13/18 (TextField.tsx:30, 92-104).
- [minor] Suggestion chips — design: 40 high, radius 20, 1px #D1D1D6, text 15/400 #111111, padding 14, chips 3 apart. Row 11 below the help text. — app: Border #C7C7CC, text 14, gap 8 (NewClosetSheet.tsx:147-156).
- [minor] Create closet and Cancel — design: Create: 358x52, #143A5E, radius 12, 16/600, 19 below the chips. Cancel: 15/600 #111111, centred, text top 31 below the button, 36 above the sheet bottom. — app: Button primary: 52 high, radius 12, label 15/600. Cancel 14/600 in a 44-high pressable, gap 16; paddingBottom 24 (NewClosetSheet.tsx:121-124, 157-158).

### Specs

S-23 New closet: S-22 underneath, a scrim, then a sheet (the sheet covers the tab bar).

- Scrim: full screen, #000000 at 0.45. Tapping it goes back.
- Sheet: x0 y476, 390x368, #FFFFFF, radius 24 (top corners show).
- Grabber 40x5 at y486 (x175), #D1D1D6, radius 3.
- 'New closet' at x16 y506: 20/700, lh 1.2, #111111.
- 'Closet name' at y543: 14/600, #111111.
- Field at x16 y565, 358x46: #FFFFFF, 1px #C7C7CC inner border, radius 10. Value 15/400 #111111 at x30 (14 inset), e.g. 'Diwali looks'.
- 'You can invite friends after you create it.' at y620: 14/400, #6B6B72.
- Chips at y648, each 40 high, #FFFFFF, 1px #D1D1D6, radius 20, padding 14, text 15/400 #111111, 3 apart:
  - 'Wedding guest' 135 wide (x16)
  - 'Office wear' 111 wide (x154)
  - 'Vacation' 90 wide (x268)
- 'Create closet' at x16 y707, 358x52: #143A5E, radius 12, label 16/600 #FFFFFF centred.
- 'Cancel' text at y790, 18 high: 15/600 #111111, centred across 390.

FLOW: Create closet → S-24 (the new closet; app onCreated → onOpen(id), ClosetsScreen.tsx:117-120); Cancel → back; tap outside → back.

Copy matches en.json closets.sheet (title, name, help, suggestions, create, cancel). The app's validation messages (empty, tooLong, taken, failed, lost) are not in the design; keep them.

### Core API
- Create a closet — yes — Mutation.closetCreate(name: String!): Closet!
- Refuse a duplicate name — no — Core refuses only empty or too-long names (p4b-report.md:28); the app checks with nameProblem/sameNameAs (closetCard.ts:35-55).

### Risks
- Matching the field's 46 / r10 / #C7C7CC look would make it differ from the shared TextField (48 / r12 / #AEAEB2) used on every other form. Add a TextField variant or accept the shared look.
- A 3dp chip gap looks like a design slip next to the 8dp elsewhere. Confirm before copying it.
- Cancel needs at least a 44 tap height. Keep the pressable at 44–48 and centre the text inside it.

## Verifier corrections (84 claims confirmed)

- **S-22 (and findings: HOW THE STAGGER WORKS)** [unsupported] Do not use shortest-column placement: S-22 puts 'Wedding guest' (index 2) on the left even though the left column is taller (294 vs 231). Item i goes to column i % 2.
  - Corrected: The design does not choose between parity and shortest-column. Parity fits only if you assume Wedding guest is index 2. If you sort the cards by top edge (Diwali y128, Office y128, Weekend y379, Wedding y442), shortest-column gives the design's layout exactly: Diwali goes left (294) and Office right (231), so Weekend goes right because 231 < 294; then Wedding goes left because 294 < 251+298. Under that order, parity would put Weekend (index 2) on the left, which is wrong. The layer order and the Notes order (Diwali, Wedding, Office, Weekend) fit neither rule. Treat the placement rule, and the order the heights-by-index use, as a product decision, not something the design fixes.
  - Evidence: Penpot S-22 'Closet boxes' children: Diwali x0 y0 h294; Wedding guest x0 y314 h254; Office wear x185 y0 h231; Weekend x185 y251 h298. Layer order and 'S-22 · Notes' flow list: Diwali looks, Wedding guest, Office wear, Weekend.
- **S-20, S-22 (findings)** [unsupported] Liked photo height = colW × [1.133, 1.445, 1.329][i % 3]; closet cover H = colW × [1.364, 1.000, 1.133, 1.387][i % 4] (stated as how the stagger works).
  - Corrected: S-20 has only 3 tiles and S-22 only 4 covers, so the design shows no repeat. The 3-cycle and 4-cycle are the mapper's extrapolation. They are fine as a build choice but should be labelled as one. The Notes say only 'two staggered columns' and 'staggered four-photo covers'.
  - Evidence: Penpot 'Liked boxes' has 3 children (photos 196/250/230). 'Closet boxes' has 4 (covers 236/173/196/240). 'S-20 · Notes': 'Change 10. Pinterest-style boxes in two staggered columns.' 'S-22 · Notes': 'Pinterest-style boards: staggered four-photo covers.'
- **S-20 (findings: SHARED BUILD)** [wrong] A ScrollView holding two column Views is enough: Liked pages are 50 items and closets are capped at 50.
  - Corrected: Pages are 50 each, but the Liked list keeps growing. loadMore fetches the next page and the cache appends it, so the list has no upper bound. A plain ScrollView renders and keeps every accumulated tile and image with no recycling, while today's FlatList virtualizes. Liked needs a virtualized masonry (FlashList v2 masonry, checked against whatever placement rule is chosen) or windowing. The 50 cap holds only for closets.
  - Evidence: cache.ts:26-35 (likedListPolicy appends pages); liked.ts:11 (LIKED_PAGE = 50 per page) and liked.ts:88-99 (loadMore → fetchMore with cursor); LikedScreen.test.tsx:122-128 (51 items after the second page); closets.ts:121 CLOSETS_MAX = 50.
- **S-20** [missed] 'pick_size' → a size picker (reuse the closets SizesSheet pattern).
  - Corrected: SizesSheet lives in features/closets/components and is not exported from the closets index. The lint layer rules forbid liked from importing closets. SizesSheet also takes several pieces and a total, and uses closetDetail.sizes strings. Reusing it means moving it to src/ui/patterns with strings passed in, or composing it in the (tabs)/liked route.
  - Evidence: eslint.config.js:19-25 ('Features never import each other'); features/closets/index.ts exports no SizesSheet; SizesSheet.tsx:8-16 (pieces[], total, onAdd(variantIds[])), :44-46 (t('closetDetail.sizes.title'/'body')).
- **S-20** [missed] Tests: LikedScreen.test.tsx:127 fires 'endReached' on testID 'liked-list', and :91 expects the 'Add {title} to bag' button to open the card. Both change.
  - Corrected: The tile-content test also breaks. It asserts size chips and '% off' on the tile, which the design removes.
  - Evidence: LikedScreen.test.tsx:83 expect(getAllByLabelText('S, sold out')).toHaveLength(3); :85 expect(getAllByText('33% off')).toHaveLength(3).
- **S-20, S-21, S-22, S-23 (change 4, phase C)** [missed] Dark mode: 'app-expo has no dark palette: colors.ts is a single as const light object' (the only blocker named).
  - Corrected: The app also locks itself to light: app.config.ts sets userInterfaceStyle 'light'. Following the phone needs 'automatic' and a new native build. All four screens also build their styles once, at module level, from the static colors object, and hard-code light rgba values. A second palette is not enough: styles must be theme-aware, through a hook or a context.
  - Evidence: app.config.ts:77 userInterfaceStyle: 'light'; StyleSheet.create at module level in LikedScreen.tsx:175, LikedItem.tsx:108, ClosetsScreen.tsx:184, NewClosetSheet.tsx:133; literals NewClosetSheet.tsx:135 'rgba(17, 17, 17, 0.5)', LikedScreen.tsx:214 'rgba(17, 17, 17, 0.86)', LikedItem.tsx:119 'rgba(255, 255, 255, 0.92)'.
- **S-20, S-22 (change 4 dark tab bar)** [missed] Dark S-20/S-22: tab bar #17120E with a #2E2622 line; icons #FFFCE3.
  - Corrected: In dark mode the selected tab icon is amber #FAB62A, not #FFFCE3. The Discover 'S' tile is #241D19, and the bag badge ring is #17120E instead of white. The app draws the Discover tab from two PNGs, so dark versions or a tinted tile are needed. Badge colours come from the shared _layout.tsx.
  - Evidence: Penpot page 02 S-20: 'Liked icon' svg-path fill #fab62a; S-22: 'Closets icon' svg-path fill #fab62a; both: 'S tile' fill #241d19, 'Bag count' stroke #17120e. App: (tabs)/_layout.tsx:15-16 (tab-discover-active.png / tab-discover.png), :91-103 badge borderColor colors.background.
- **S-20** [wrong] Page white (colors.background); bare photo with 14 corners; text directly on the page (LikedItem.tsx:109-111).
  - Corrected: The facts are right but the citation is partly wrong. The page colour is set in LikedScreen.tsx:176, root backgroundColor colors.background. LikedItem.tsx:109-111 holds only the item and photo styles.
  - Evidence: LikedScreen.tsx:176 root: { flex: 1, backgroundColor: colors.background }; LikedItem.tsx:111 photo aspectRatio 4/5, borderRadius 14.
