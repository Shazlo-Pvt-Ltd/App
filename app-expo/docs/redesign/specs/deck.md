# deck

## Group findings

GROUP: Discover deck and card (S-10, S-11, S-12, S-13, S-14, S-19). All six boards were exported and measured in Penpot (page "01 · App"; dark versions on "02 · Dark mode"). Design coordinates are measured from the frame top. The frames draw no status bar, so in the app add the safe-area top.

SHARED PIECES THIS GROUP OWNS (other screens reuse them)
1. Card front: app-expo/src/ui/patterns/ProductCardFront.tsx. Discover, Liked card, bag card, closet piece and the store deck all use it. Change 3 is built here once. Every query that fills a CardProduct has to add the new fields: features/feed/api/feed.ts, liked/api/liked.ts, liked/api/likedCard.ts, cart/api/bag.ts, cart/api/bagCard.ts, closets/api/closet.ts. The app has no shared GraphQL fragment today; add one (e.g. `fragment CardProductFields on Product { … rating { average count } sizeChart { sizeGroup unit columns rows { size values } photoUrl } }`). Extend the CardProduct interface (ui/patterns/productDisplay.ts:16) with `rating?: { average: number; count: number } | null` and `sizeChart?: … | null`.
2. Card faces: FlippableProductCard (ui/patterns/FlippableProductCard.tsx:50) has two faces today (front, details). The design needs three: front, details (S-12) and size guide (S-13). Both backs are the same white 358x600 card with r22, a header and a Close X. Swiping stays off while either back shows (SwipeDeck.tsx:133 `enabled: !flipped`).
3. Top bar: DiscoverHeader. Add the coins pill (behind a flag) and the filter-pill row. The row is new; DeckScreen.tsx:246 says it was left out on purpose.
4. Tab bar: (tabs)/_layout.tsx already matches the design: five icon-only tabs, the S tile, the amber badge. The only difference is height, 72 in the design vs 74 in the app.

TOKENS
Every value the design uses already exists in colors.ts: #143A5E brand, #FAB62A accent, #F6C752 goldSolid, #EDEDF0 cardPlaceholder, #EFEFF2 tabBorder, #4A4A50 textSecondary, #6B6B72 textTertiary, #D1D1D6 sheetHandle, #111111 textPrimary.
- The card back is pure #FFFFFF, not cardBack #F4F4F6.
- The back's divider is #EFEFF2, not divider #E6E6EA.
- Dark mode needs new tokens: bg #0E0B09, surface #1A1512, raised #241D19, border #2E2622, strong border #3A302A, tab bar #17120E, text #FFFCE3, secondary #D9CFC2, tertiary #B5AA9C, scrollbar #4A3F37.
- The coins image is a stack of gold coins. It is in no asset folder. Export it from Penpot shape b52a743b-8e21-8095-8009-1937c0a047f6 (32x24) at @2x and @3x.

ICON MAPPING (Ionicons unless noted)
- Filter button: options-outline 18. Profile: person-outline 28. Share: arrow-redo 26. Details: information-circle-outline 28. Close: close 24. Hint arrow: arrow-up 13.
- Offline: a wifi-off glyph (slash over wifi arcs), 17, stroke 1.8. Ionicons has none; use MaterialCommunityIcons wifi-off or an SVG.
- Golden star: filled star 14, #FAB62A.
- Tab bar: bookmark-outline, search-outline, heart-outline, bag-outline, all 26.

FEATURE FLAG
The app has no flag mechanism. lib/env.ts reads build-time `extra` from app.config.ts, so a `mysteryCoins` boolean there is the obvious place. Core has no coins API: schema.graphql has no coin, reward or mystery type.

COPY CHANGES IN en.json
- discover.woman "WOMAN" → "WOMEN"; discover.man "MAN" → "MEN".
- deck.offline → "You are offline. Keep swiping: we save your swipes and send them when you are back."
- New keys: card.sizeGuide "Size guide"; card.reviews ("{{count}} reviews", count shown compact: 4k, 1.1k); a rating accessibility label; products.reviews "Reviews"; products.reviewPhotos "Photos from customers. Tap one to see it bigger."; products.boughtSize; sizeGuide.title "Size guide"; sizeGuide.subtitle "{{title}} · in {{unit}}"; sizeGuide.size "Size"; names for Core's lower-case columns (waist, hip, inseam, length, chest, shoulder, sleeve, bust); filter pills "Brand", "Price", "Product", "Color", "Size".

BRAND LINE: NEEDS THE USER'S DECISION
The design's card front and both backs show no brand line. The app shows brandLine() above the title on the front (ProductCardFront.tsx:154) and on the back (ProductCardBack.tsx:32).

SIDE EFFECTS OF THIS RUN
The Penpot plugin tab was suspended. To wake it I asked for screen access and brought Brave, which holds the Penpot file, to the front. That also opened a Google Chrome window by mistake (the "What's new" page); the user may want to close it. Nothing in the Penpot file or the repo was changed. One helper was stored under `storage.g10` in the plugin's session storage.

## S-10 · Discover · Women — needs-changes

**Route:** /(tabs)/index (Discover tab)

**Files:** app-expo/src/app/(tabs)/index.tsx, app-expo/src/app/(tabs)/_layout.tsx, app-expo/src/features/feed/screens/DeckScreen.tsx, app-expo/src/features/feed/components/DiscoverHeader.tsx, app-expo/src/features/feed/components/SwipeDeck.tsx, app-expo/src/ui/patterns/ProductCardFront.tsx, app-expo/src/ui/patterns/FlippableProductCard.tsx, app-expo/src/ui/patterns/productDisplay.ts, app-expo/src/features/feed/api/feed.ts, app-expo/src/features/feed/hooks/useDeck.ts, app-expo/src/features/feed/deck/deckController.ts, app-expo/src/lib/i18n/en.json, app-expo/src/lib/env.ts

### Changes
- **Change 1** (in app: no). Evidence: DiscoverHeader.tsx:25: "The design's coins counter is left out on purpose." Core's schema.graphql has no coins, rewards or mystery type.
  - Build: Show a Mystery coins pill when the flag is on; when it is off, render nothing. Place it between MEN and the profile icon, 63x32 at x267 y19, so its left edge is 19 past MEN's text and its right edge 6 before the profile hit box. Fill #143A5E, radius 16. Contents: the coins image 32x24 at (3,4); then, 6 apart, the count in Inter 15/700, line height 18, #F6C752, at (41,7); right padding 11. The pill grows with the digits. It is a button that opens S-15 Mystery coins. With no Core API, show 0 or a local stub. accessibilityLabel e.g. 'Mystery coins, 0'. For guests, see risks.
- **Change 2** (in app: partly). Evidence: The logo, switch and profile exist (DiscoverHeader.tsx:30-84). The labels read WOMAN/MAN (en.json:143-144). There is no coins pill and no filter row (DeckScreen.tsx:246-247: "The design's filter row (44dp) is left out until the filters are built"). useDeck/fetchSlate send only { gender } (feed.ts:50).
  - Build: (a) Rename the labels to WOMEN / MEN. (b) Add the coins pill (change 1). (c) Under the header, 10 below its 54px content line, add a filters row 32 high that scrolls horizontally from x16 and runs past the right edge (no right padding; the last pill is cut). Gap 8. Items: a Filter button 40x32, fill rgba(255,255,255,0.86), r16, with options-outline 18 #111111 centred; a divider 1x20 rgba(17,17,17,0.2), vertically centred; then five pills 'Brand', 'Price', 'Product', 'Color', 'Size', each 32 high, r16, the same 0.86 white fill, no border, padding 0 14, Inter 14/500 #111111, no chevrons. The design has no selected or active pill state. Every item opens S-16 Filters, a full-screen page whose sections are Show (Women/Men/All), Price (range slider, Min/Max fields), Category chips and Fabric chips, plus Reset and Show results, which goes back to S-10. S-16 has no Brand, Color or Size section, so those pills only open the page. The card moves down to 12 below the row. The applied filters must reach FeedInput: thread a filters object through the deck controller (today setGender only) and reload the slate when it changes.
- **Change 3** (in app: partly). Evidence: Original price and % off are built: ProductCardFront.tsx:161-171, priceLine at productDisplay.ts:65 (Variant.mrpPaise; percent = round((mrp-price)/mrp*100)). There is no rating row: ProductCardFront.tsx:35 "Left out on purpose: … its rating line", and the Feed query (feed.ts:9-36) does not fetch rating.
  - Build: Add `rating { average count }` to the feed query and the shared card fragment, and to CardProduct. Above the existing MRP row, add a right-aligned rating row 16 high, gap 5: average with one decimal (toFixed(1)), Inter 13/600 #FFFFFF; a golden star 14x14 #FAB62A; '|' 13/400 #FFFFFF at opacity 0.55; '{count} reviews' 13/500 #FFFFFF, with the count compacted (4000 → '4k', 1100 → '1.1k', under 1000 the plain number). Gaps: rating row → MRP row 5; MRP row → price 4 (app has 6). MRP row: price 13/400 #FFFFFF at opacity 0.7 with line-through; gap 6; '25% off' 13/700 #FAB62A (already as built). Hide the rating row when rating is null; Core returns null under 3 approved reviews (catalog/ratings.py MIN_REVIEWS_SHOWN = 3). Keep the MRP row hidden when there is no discount (already the case).
- **Change 4** (in app: no). Evidence: colors.ts is a single light palette. Nothing in the app reads the colour scheme.
  - Build: Phase C. Dark S-10 changes:
- Screen: flat #0E0B09 background, no gradient.
- WOMEN/MEN: #FFFCE3; the unselected one at opacity 0.62.
- Coins pill: #241D19 with a 1px inner stroke #3A302A; count still #F6C752.
- Filter button and pills: #1A1512 with a 1px inner stroke #2E2622; text and icons #FFFCE3; divider #3A302A.
- Profile icon: #FFFCE3.
- Tab bar: #17120E, top line #2E2622, icons #FFFCE3, S tile on #241D19, badge ring #17120E.
- The card front does not change; share and (i) stay #111111.

### Other differences
- [major] Brand line on the card front — design: No brand line; the title is the only text at bottom left — app: Brand, 12/700 uppercase with letter-spacing 1.2 at opacity 0.85, above the title (ProductCardFront.tsx:153-155)
- [major] Size guide link on the card — design: 'Size guide', Inter 13/600 #FFFFFF underlined, right-aligned 18 from the card's right edge, vertically centred on the size chips. Opens S-13. — app: Missing (ProductCardFront.tsx:35)
- [major] Filters row — design: Filter button, divider and five pills under the header (see change 2) — app: Missing; the space is left to the card (DeckScreen.tsx:246-250)
- [minor] Collection labels — design: WOMEN / MEN — app: WOMAN / MAN (en.json:143-144)
- [minor] Title width — design: Box 167 wide (47% of the card), 17/500, line height 21.25, at most 2 lines — app: maxWidth 56%, line height 21 (ProductCardFront.tsx:267)
- [minor] Gap from the chips row to the bottom row — design: 15 — app: 12 (the fade's gap)
- [minor] Share button top — design: 22 — app: 20 (ProductCardFront.tsx:213)
- [minor] Header layout — design: Logo 103.8x30 at y19; tab labels at y26 with the underline 2 below the text (y44); profile box 40x40 at y14, 14 from the right edge — app: Header 60 high, padded 10/12/0/16, label paddingBottom 3, profile box 44 (DiscoverHeader.tsx:88-106). Keep 44 for touch.
- [minor] Tab bar height — design: 72; hit boxes 52x48 at top 6, 74 apart — app: 74 + inset, padding bottom 14 (_layout.tsx:19)

### Specs

Frame 390x844 with no status bar drawn; y values are from the frame top. Background: linear gradient top to bottom, #5F5770 at 0, #9C94AC at 110, #D8D3E0 at 240, #F4F2F7 at 360, #FFFFFF at 480 px (the app already has this).

TOP BAR (x16, y14 to 96)
- Logo image: 103.8x30 at (16,19).
- WOMEN tab: hit box 70x36 at (128,16). Label 'WOMEN', Inter 13/600, letter-spacing 2, line height 16, #FFFFFF, at (132,26). Selected underline 60x2 #FAB62A at (132,44).
- MEN tab: hit box 46x36 at (202,16). Label 'MEN' at (206,26), opacity 0.62 when unselected. Its underline (36x2) is transparent when unselected.
- Mystery coins pill: 63x32 at (267,19), #143A5E, r16. Coins image 32x24 at pill (3,4). Count '0', Inter 15/700, #F6C752, at pill (41,7).
- Profile: hit box 40x40 at (336,14). Person outline icon 28, stroke 1.5, #111111, at (342,20).

FILTERS ROW (y64, height 32, from x16, gap 8, scrolls horizontally)
- Filter button 40x32: rgba(255,255,255,0.86), r16, options icon 18 #111111 (stroke 1.8).
- Divider 1x20, rgba(17,17,17,0.2).
- Pills (widths): Brand 68, Price 63, Product 81, Color 65, Size 57. Each: r16, same fill, padding 0 14, Inter 14/500 #111111.

CARD (16,108), 358x662, ending at y770
- Fill #EDEDF0 under the photo, r22, shadow 0 10 28 rgba(17,17,17,0.12). The photo covers the card.
- Photo segments: top 10, inset 14 left and right, 3 high, gap 4, r2. Current one rgba(17,17,17,0.75); others 0.16.
- Share: 44x44 at card (10,22); arrow-redo, filled, 26, #111111.
- Details (i): 44x44 at card (304,20); info-circle outline 28, stroke 1.6, #111111. Opens S-12.
- Shade: from card y435 to the bottom (227 high). Black gradient, opacity 0 at 0%, 0.5 at 45%, 0.84 at 100%.
- Size chips: card y528, x18; each 30 high, label width + 20 (34 minimum), gap 6, r15. Border 1px inside, rgba(255,255,255,0.75); fill transparent; label Inter 12/500 #FFFFFF.
  - Sold out (XS): whole chip at opacity 0.45; label 12/600 with line-through.
  - Selected: fill #FFFFFF, border 1.5 #FFFFFF, label 12/800 #111111.
  - Tapping a size goes to S-14.
- 'Size guide' link: 13/600 #FFFFFF underlined, right edge 18 from the card's right, label at y535. Opens S-13.
- Bottom row: 18 above the card bottom, aligned to its bottom edge.
  - Left: title only, 17/500, line height 21.25, #FFFFFF, max 2 lines, 167 wide at x18, ending at y645.
  - Right column, right-aligned at x340 (18 from the card's right):
    1. Rating row (y573, 16 high, gap 5): '4.6' 13/600 #FFFFFF; star 14 #FAB62A; '|' 13/400 #FFFFFF at opacity 0.55; '4k reviews' 13/500 #FFFFFF.
    2. 5 below, MRP row (gap 6): '₹3,999' 13/400 #FFFFFF at opacity 0.7, line-through; '25% off' 13/700 #FAB62A.
    3. 4 below, price '₹2,999': Inter 30/600, line height 30, letter-spacing -0.8, #FFFFFF, right-aligned, ending at y644.
- Sample product: 'Mid Rise Barrel Jeans'; sizes XS (sold out), S, M, L, XL.

TAB BAR (y772, height 72, #FFFFFF)
- 1px top line #EFEFF2.
- Five hit boxes 52x48 at x 21, 95, 169, 243, 317 (74 apart), top 6:
  - Discover: S tile image 30x30, r5 (active).
  - Closets: bookmark outline 26, stroke 1.6.
  - Stores: search 26, stroke 1.8.
  - Liked: heart outline 26, stroke 1.6.
  - Bag: bag outline 26, stroke 1.6.
  - All icons #111111.
- Bag badge: 18x18 #FAB62A, r9, 1.5px white ring on the inside; '3' Inter 10/600 #143A5E; at the bag box's (30,4).

WHERE THINGS GO
- Tabs: Discover S-10, Closets S-22, Stores S-38, Liked S-20, Bag S-28.
- Top bar: WOMEN S-10, MEN S-11, coins S-15, profile S-40, filters S-16.
- Swipes: right likes, left passes, up adds to the bag, down saves to a closet (as built).

### Core API
- The deck by collection and filters — yes — feed(input: FeedInput!): FeedBatch!. FeedInput { gender, minPricePaise, maxPricePaise, fabric, categories, vendorIds, source, minDiscountPercent, colors, cities, brands }
- Card rating: star, average, review count — yes — Product.rating: Rating, where type Rating { average: Float! count: Int! }. Null under 3 approved reviews.
- Original price and % off — yes — Variant.mrpPaise: Int!, Variant.pricePaise: Int!, Product.minPricePaise: Int!
- Whether to show the Size guide link — yes — Product.sizeChart: SizeChart (null when there is no chart)
- Options for the filter pills (S-16) — partly — feedFilterOptions(gender: ProductGender): FilterOptions! { priceRange, categories, colors, materials, stores, cities }. It has no brand list (FeedInput.brands exists, but there are no options to pick from) and no size filter at all.
- Mystery coins balance — no — No coins, rewards or mystery type in schema.graphql
- Swipes, restart, add to bag, save — yes — swipeEventsRecord(inputs: [SwipeInput!]!): SwipeBatchResult!; feedRestart: Boolean!; cartAdd(variantId, quantity): Cart!; closetAddItem(closetIds, productId): [Closet!]!

### Risks
- Coins for guests: the guest header shows JOIN NOW instead of the profile icon (DiscoverHeader.tsx:61-83). Logo + WOMEN + MEN + coins pill (63) + JOIN NOW (about 100) overflows 390. Decide whether guests see coins.
- Filter pills: Brand, Color and Size have no section on S-16, Core has no size filter and gives no brand options. The pills will open a page that lacks what they name.
- Removing the brand line (as in the design) loses the label for scraped items and multi-brand stores. Confirm with the user.
- Adding rating and sizeChart to the feed adds two batched lookups per slate on Core (dataloaders); check feed latency.
- Compact count format: Intl 'compact' in en-IN gives '4K' and '1L'. The design wants lower-case '4k' and '1.1k', so write a small formatter.

## S-11 · Discover · Men — needs-changes

**Route:** /(tabs)/index with the collection set to man

**Files:** app-expo/src/features/feed/screens/DeckScreen.tsx, app-expo/src/features/feed/components/DiscoverHeader.tsx, app-expo/src/ui/patterns/ProductCardFront.tsx, app-expo/src/features/feed/api/feed.ts, app-expo/src/lib/i18n/en.json

### Changes
- **Change 3** (in app: partly). Evidence: Same as S-10: MRP and % off at ProductCardFront.tsx:161-171; no rating row (ProductCardFront.tsx:35); the feed query lacks rating (feed.ts:9-36).
  - Build: Nothing beyond S-10: the shared card front gets the rating row. Example values: 4.4 rating, '1.1k reviews', '₹1,499' struck through, '33% off', price '₹999'.
- **Change 2** (in app: partly). Evidence: The switch selects MEN through GENDER_OF (DeckScreen.tsx) and sends FeedInput.gender MEN. The label reads 'MAN' (en.json:144).
  - Build: Same top bar as S-10, with MEN selected: the MEN label at full opacity with a 36x2 #FAB62A underline at (206,44); WOMEN at opacity 0.62 with no underline. The coins pill and filter row are identical to S-10.

### Other differences
- [minor] Label — design: MEN — app: MAN (en.json:144)
- [major] Brand line, Size guide link and filters row — design: Same as S-10 — app: Same gaps as S-10

### Specs

Identical to S-10 in every measurement. Only these differ: the MEN label at opacity 1 with its underline 36x2 #FAB62A at (206,44); the WOMEN label at opacity 0.62, underline transparent. Sample card: title 'Oversized Graphic Tee'; rating row '4.4', star, '|', '1.1k reviews'; MRP '₹1,499' at 0.7 opacity with line-through, '33% off' #FAB62A; price '₹999' 30/600. The share and (i) icons stay #111111 even on a dark photo (as in the app).

### Core API
- The men's deck — yes — feed(input: { gender: MEN }): FeedBatch!; enum ProductGender { WOMEN MEN UNISEX }
- Rating — yes — Product.rating: Rating { average: Float!, count: Int! }
- MRP — yes — Variant.mrpPaise: Int!

### Risks
- Each collection has its own filter state on S-16 ('Show: Women/Men/All'). Decide whether the WOMEN/MEN switch and the Show filter are the same setting; otherwise they can disagree.

## S-12 · Product details (card flipped) — needs-changes

**Route:** /(tabs)/index: the top card flipped in place (no route of its own)

**Files:** app-expo/src/ui/patterns/FlippableProductCard.tsx, app-expo/src/ui/patterns/ProductCardBack.tsx, app-expo/src/features/products/components/ProductDetailsBody.tsx, app-expo/src/features/products/api/productDetails.ts, app-expo/src/features/feed/components/SwipeDeck.tsx, app-expo/src/lib/i18n/en.json

### Changes
- **Change 4** (in app: no). Evidence: ProductCardBack.tsx:73 uses colors.cardBack, a light-only value.
  - Build: Phase C. Dark card back:
- Card: #1A1512.
- Title and headings: #FFFCE3.
- Price, paragraphs and review text: #D9CFC2.
- Caption: #B5AA9C.
- Divider and review-card border: #2E2622; review card #1A1512.
- Scroll indicator: #4A3F37.

### Other differences
- [major] Reviews section — design: Shown in this order:
- Heading 'Reviews'.
- Caption 'Photos from customers. Tap one to see it bigger.'
- A row of customer photos.
- Review cards, each with the first name, '· bought size M' and one line of text. — app: Missing. ProductDetailsBody.tsx:15 still says Core has no reviews, which is no longer true.
- [major] Back header contents — design: Title plus the price alone ('₹2,999', Inter 15/400 #4A4A50). No brand, no MRP, no % off. — app: Brand line, title, price 15/700 #111111, MRP with line-through, and % off in #B7791F (ProductCardBack.tsx:32-50).
- [minor] Card colour and height — design: #FFFFFF, 358x600 (62 shorter than the front; empty background below) — app: #F4F4F6, full deck height (ProductCardBack.tsx:73)
- [minor] Header padding and divider — design: Title at card (20,24). Close: X 24 in a 40x40 box at (306,22). Divider 1px #EFEFF2 at card y84. — app: Padding 18/10/12/20, close box 44 (keep 44 for touch), divider #E6E6EA (ProductCardBack.tsx:80-89)
- [minor] Section type — design: Headings 17/600 #111111. Text 15/400, line height 21.3 (1.42), #4A4A50. 5 between a heading and its text; 18 between sections. Body padding: top 20, left 20, right 26 (text 312 wide). — app: Headings 16/600; text 14/400, line height 21; gaps 6/20; padding 18/20/22 (ProductDetailsBody.tsx:75-79)
- [minor] Scroll indicator — design: Always visible: 3x300, #D1D1D6, r2, at card (338,98) — app: Platform default
- [minor] Return text — design: 'Easy 7-day return policy. Items must be unused and in original packaging. Refunds processed within 5–7 business days.' — app: 'Easy {{count}}-day return policy.' Keep the app's: it states only what Core says (returnWindowDays).

### Specs

The top bar, filters row and tab bar are exactly as on S-10 (WOMEN selected) and stay active.

CARD BACK: (16,108), 358x600, #FFFFFF, r22, shadow 0 10 28 rgba(17,17,17,0.12). Contents scroll inside.

HEADER
- Title (product title): Inter 18/600, line height 22, #111111, at card (20,24).
- Subtitle (price only, from priceLine): Inter 15/400, line height 18, #4A4A50, at (20,52).
- Close: X icon 24 #111111 centred in a 40x40 box at (306,22). It flips back to the front.
- Divider: 1px #EFEFF2, full width, at card y84.

BODY (padding top 20, left 20, right 26)
Each section is a heading (Inter 17/600, line height 21, #111111), then 5 gap, then text (Inter 15/400, line height 21.3, #4A4A50). 18 between sections. The sections, in order:
- 'Description' (Product.description)
- 'Material' (Product.fabric)
- 'Return and delivery' (returnable / returnWindowDays)
- 'Reviews':
  - 5 below the heading: caption 'Photos from customers. Tap one to see it bigger.', Inter 14/400 #6B6B72.
  - 7 below: a horizontal row of review photos, each 56x74, r8, gap 6 (5 fit).
  - 14 below: review cards, each 304 wide by 60 high, #FFFFFF, 1px inner border #EFEFF2, r10, padding 12 top and 14 left:
    - Line 1: first name, Inter 15/600 #111111 (e.g. 'Aarohi'), then ' · bought size M', Inter 15/400 #4A4A50.
    - 4 below: the review text, Inter 14/400 #4A4A50, one line, ending in an ellipsis.
  - The design shows no stars per review and no rating summary.

Scroll indicator: 3x300, #D1D1D6, r2, at card (338,98).

Sample copy:
- Description: 'High-rise barrel jeans with a curved leg and a relaxed fit through the hip. Five pockets and a zip fly.'
- Material: '100% premium cotton. Breathable and lightweight for all-day comfort.'

### Core API
- Description, material, returns — yes — product(id: UUID!): Product with description, fabric, returnable, returnWindowDays (productDetails.ts:5-15 fetches them)
- Reviews: photos, first name, text — yes — productReviews(productId: UUID!, cursor: String, limit: Int): [PublishedReview!]!, where PublishedReview { id rating body authorFirstName approvedAt cursor photoUrls }
- 'bought size M' on a review — no — PublishedReview has no size or variant field
- A bigger view when a review photo is tapped — yes — PublishedReview.photoUrls (signed links, valid for an hour). The app needs a viewer; none is designed in this group.

### Risks
- '· bought size M' cannot be built: Core's PublishedReview has no size. Ask Core for it or drop it.
- Review photo links expire after an hour: refetch on open (cache-and-network, as productDetails.ts does).
- The design shows no empty Reviews state. Hide the section when productReviews returns [].
- The 600 height and white back are deliberate: confirm they should not fill the deck height on small phones.

## S-13 · Size guide — not-built

**Route:** None: build it as a third face of the top card, opened by 'Size guide' on the card front

**Files:** app-expo/src/ui/patterns/FlippableProductCard.tsx, app-expo/src/ui/patterns/ProductCardFront.tsx, app-expo/src/ui/patterns/productDisplay.ts, app-expo/src/features/feed/api/feed.ts

### Changes
- **Change 4** (in app: no). Evidence: There is no screen, so there is nothing to theme.
  - Build: Phase C. Dark size guide:
- Card: #1A1512.
- Title and table values: #FFFCE3.
- Subtitle: #D9CFC2.
- Drawing box: #241D19 with a 1px inner border #2E2622; drawing guides and labels #FFFCE3.
- Table header and footnote: #B5AA9C.
- Row lines: #2E2622.

### Other differences
- [major] The whole screen — design: Card back with a measurement drawing and a size table in cm — app: Missing (ProductCardFront.tsx:35: 'its screen comes later'). The Liked, bag and closet cards also leave the link out (BagCardScreen.tsx:32, ClosetPieceScreen.tsx:31).

### Specs

Top bar, filters row and tab bar as on S-10.

CARD: (16,108), 358x600, #FFFFFF, r22, shadow 0 10 28 rgba(17,17,17,0.12). No divider under the header.

HEADER
- Title 'Size guide': Inter 18/600, line height 22, #111111, at card (20,24).
- Subtitle '{product title} · in {unit}' (e.g. 'Mid Rise Barrel Jeans · in cm'): Inter 15/400 #4A4A50, at (20,52).
- Close: X 24 #111111 in a 40x40 box at (306,22). Goes back to the card front.

DRAWING BOX: card (20,94), 318x192, #FFFFFF, 1px inner border #EFEFF2, r14.
- Line drawing of jeans, 110x160 (outline #111111), at box (104,18).
- Measurement guides in navy #143A5E, 1.5 thick:
  - 'Waist': a 72-wide line above the waistband, label centred above it.
  - 'Hip': a dashed line across the hips, label at the left.
  - 'Length': a vertical line, 146 tall, right of the drawing, label to its right at mid-height.
  - 'Inseam': label under the legs.
- Labels: Inter 10/600 #143A5E.

TABLE: header at card y322, 36 below the box.
- Column x positions: Size 20, then Core's columns at 68, 132, 174, 258.
- Header row: 'Size', 'Waist', 'Hip', 'Inseam', 'Length', Inter 15/400, line height 18, #6B6B72.
- Rows: the first 34 below the header, then every 36. Size label Inter 15/700 #111111; values Inter 15/400 #111111.
- A 1px #EFEFF2 line, 318 wide, 26 below each row's top, between rows only (none under the last).
- Sample data:
  - XS 64 / 88 / 76 / 100
  - S 68 / 92 / 77 / 101
  - M 72 / 96 / 78 / 102
  - L 78 / 102 / 79 / 103
  - XL 84 / 108 / 80 / 104

FOOTNOTE: 16 below the table, 318 wide, Inter 13/400, line height 1.4, #6B6B72: 'Lay a pair you own flat and measure it the same way. Sample numbers; each brand will send its own chart.'

FLOW: 'Size guide' on the card (S-10, S-11, S-14, S-19) opens this; Close goes back. The deck does not swipe while it shows.

### Core API
- Size table — yes — Product.sizeChart: SizeChart { sizeGroup: String!, unit: String! ('cm'), columns: [String!]! (lower-case, e.g. waist, hip, inseam, length), rows: [SizeChartRow!]! { size: String!, values: [Float]! }, photoUrl: String }
- Which drawing to show — partly — SizeChart.sizeGroup is tops, bottoms, dresses or jackets ('the app picks the diagram by it', catalog/graphql.py:134). SizeChart.photoUrl is the brand's optional photo.

### Risks
- Only the bottoms (jeans) drawing is designed. Tops, dresses and jackets need their own drawings, or SizeChart.photoUrl, or no drawing.
- Measurement values can be null (left blank by the brand): show a dash. Values can have one decimal.
- The footnote is design copy: 'Sample numbers; each brand will send its own chart.' must not ship, and 'Lay a pair…' fits bottoms only. Write copy per size group.
- Columns arrive lower-case and vary by group (chest, shoulder, sleeve, bust…): map them to i18n labels. Table column widths must fit 4 measurement columns at 15px in 318.
- Hide the 'Size guide' link when sizeChart is null. Scraped items never have one (chart_vendor_id is None).

## S-14 · Size picked — needs-changes

**Route:** /(tabs)/index: a size chip selected on the top card

**Files:** app-expo/src/ui/patterns/ProductCardFront.tsx, app-expo/src/features/feed/screens/DeckScreen.tsx, app-expo/src/ui/patterns/productDisplay.ts, app-expo/src/lib/i18n/en.json

### Changes
- **Change 3** (in app: partly). Evidence: MRP and % off at ProductCardFront.tsx:161-171; no rating row (ProductCardFront.tsx:35). The hint pill and selected chip exist (ProductCardFront.tsx:111-116 and 135-142; en.json card.sizePicked 'Size {{size}} picked · swipe up to add to bag').
  - Build: As S-10: add the rating row above the MRP row. The price shown follows the picked size, as priceLine already does.

### Other differences
- [minor] Hint pill — design: 26 high, rgba(255,255,255,0.2), r13, padding 0 10 0 9, gap 6; up arrow 13x13, stroke 2, #FFFFFF; text Inter 13/500 #FFFFFF — app: Padding 5/10, rgba(255,255,255,0.18), arrow-up 14, text 12/500 (ProductCardFront.tsx:239-249)
- [major] Size guide link next to the chips — design: Present, as on S-10 — app: Missing

### Specs

S-10 with size M picked. Only the differences are listed:
- Hint pill: card (18,490), 277x26, rgba(255,255,255,0.2), r13, a row with padding 0 10 0 9 and gap 6. It holds an up arrow (13x13, stroke 2, #FFFFFF) and 'Size M picked · swipe up to add to bag' in Inter 13/500 #FFFFFF. 12 above the chips row (card y528).
- Selected chip M: 34x30, fill #FFFFFF, 1.5px inner border #FFFFFF, label Inter 12/800 #111111.
- Everything else matches S-10: chips, 'Size guide', rating row '4.6 ★ | 4k reviews', MRP '₹3,999' at 0.7 with line-through, '25% off' #FAB62A, price '₹2,999'.

FLOW: swipe up adds the picked size to the bag (as built: cartAdd, held until Core answers).

### Core API
- Add the picked size to the bag — yes — cartAdd(variantId: UUID!, quantity: Int!): Cart!
- Record the swipe — yes — swipeEventsRecord(inputs: [SwipeInput!]!): SwipeBatchResult! (action CART)
- Rating and MRP — yes — Product.rating: Rating; Variant.mrpPaise: Int!

### Risks
- On a narrow card, the longest hint text (e.g. 'Size 3XL picked · swipe up to add to bag') at 13px may not fit beside nothing but 322px of width. Check on a 360dp phone.

## S-19 · Offline — needs-changes

**Route:** /(tabs)/index while the deck is offline (deck.offline)

**Files:** app-expo/src/features/feed/screens/DeckScreen.tsx, app-expo/src/features/feed/components/OfflineBanner.tsx, app-expo/src/ui/patterns/ProductCardFront.tsx, app-expo/src/lib/i18n/en.json

### Changes
- **Change 3** (in app: partly). Evidence: The card is flex:1 and its bottom block is anchored to the card's bottom (ProductCardFront.tsx:105-110), so it already shrinks under the banner. The rating row is missing (ProductCardFront.tsx:35).
  - Build: Nothing beyond S-10. The shorter card (595 instead of 662) keeps the same bottom block: chips, 'Size guide', rating row, MRP row and price, anchored to the bottom with 18 padding.
- **Change 4** (in app: no). Evidence: OfflineBanner uses colors.brand (OfflineBanner.tsx).
  - Build: Phase C: banner #241D19, text and icon #FFFCE3.

### Other differences
- [minor] Banner text — design: 'You are offline. Keep swiping: we save your swipes and send them when you are back.' Inter 14/400, line height 1.35 (18.9) — app: 'You are offline. You are swiping pieces already saved on your phone.' 13/400, line height 17.5 (en.json:311; OfflineBanner.tsx)
- [minor] Banner box — design: 358x54, r10, padding 8 top and bottom, 14 left; icon-to-text gap 11; wifi-off icon 17, stroke 1.8 — app: r8, padding 10/12, gap 10, cloud-offline-outline 18 (OfflineBanner.tsx:14 and 29-32)
- [minor] Spacing — design: Banner 12 below the filters row; card 13 below the banner — app: Banner marginBottom 12 plus deckArea paddingTop 8, so 20 to the card

### Specs

Top bar and filters row as on S-10.

OFFLINE BANNER: (16,108), 358x54, #143A5E, r10.
- Icon: wifi-off (slash over wifi arcs), 17x17, stroke 1.8, #FFFFFF, at banner (14,18).
- Text at banner (42,8), 300 wide, 2 lines: 'You are offline. Keep swiping: we save your swipes and send them when you are back.' Inter 14/400, line height 18.9, #FFFFFF.

CARD: (16,175), 13 below the banner. 358x595, ending at y770. Same styles as S-10, with all contents anchored to the bottom:
- Shade 227 high from the bottom.
- Chips row 134 above the bottom, with 'Size guide' at the right.
- Rating row, MRP row and price as on S-10; price bottom 18 above the card bottom.
- Segments, share and (i) at the same top offsets (segments at 10; share at (10,22); (i) at (304,20)).

Tab bar as on S-10.

### Core API
- Queued swipes sent when back online — yes — swipeEventsRecord(inputs: [SwipeInput!]!): SwipeBatchResult! (already used by the flusher)
- Rating and MRP on cards already saved on the phone — yes — Product.rating, Variant.mrpPaise, but only if the cached slate was fetched with the new fields

### Risks
- Slates cached before the update lack rating and sizeChart. The card must treat them as absent (hide the rating row and the Size guide link), not crash.
- Opening 'Size guide' or the details flip offline: details use product(id) (cache-and-network) and reviews need the network. The design shows no offline state for the backs.

## Verifier corrections (72 claims confirmed)

- **Shared (card front, change 3)** [wrong] The app has no shared GraphQL fragment today; add one (e.g. `fragment CardProductFields on Product {…}`) to every query that fills a CardProduct.
  - Corrected: The app already uses shared fragments: `fragment BagCart on Cart` (shared by Bag, CartSetQuantity and CartRemove) and `fragment CheckoutAttemptFields`. The mapping also missed a consequence. Codegen uses the client preset, which masks fragments. A CardProductFields spread would hide those fields in each query's result type, so data.feed.products, likedCard, bagCard and closet entries would stop being assignable to CardProduct. Every caller would then have to unmask with useFragment or getFragmentData: feed.ts:55 fetchSlate, likedCard.ts:54, bagCard.ts:52, and the closet entries. Alternative: add the new fields inline to each query.
  - Evidence: app-expo/src/features/cart/api/bag.ts:14 `fragment BagCart on Cart`, bag.ts:79 `useFragment(BAG_CART, data?.cart)`; app-expo/src/features/checkout/api/checkout.ts:5 imports `useFragment as readFragment`, checkout.ts:10 `fragment CheckoutAttemptFields`; app-expo/codegen.ts:15 `preset: 'client'`
- **Shared (tab bar), S-10** [wrong] Tab bar: (tabs)/_layout.tsx already matches the design; the only difference is height (72 vs 74).
  - Corrected: In the design the active tab's icon is navy #143A5E: the filled heart on S-20, the filled bookmark on S-22, the filled bag with a navy stroke on S-28, and the navy search outline on S-38. The app draws every tab icon in textPrimary #111111, focused or not. It also switches Stores to the filled 'search' glyph, where the design keeps the outline. The active colour therefore differs as well as the height.
  - Evidence: Penpot 01 · App: S-20 'Liked icon' svg-path fill #143a5e; S-22 'Closets icon' fill #143a5e; S-28 'Bag icon' fill and stroke #143a5e; S-38 'Stores icon' stroke #143a5e with no fill. app-expo/src/app/(tabs)/_layout.tsx:26 `<Ionicons name={focused ? filled : outline} color={colors.textPrimary} …/>`
- **Shared (card front)** [wrong] Discover, Liked card, bag card, closet piece and the store deck all use ProductCardFront.
  - Corrected: app-expo has no store deck. The Stores tab is a placeholder (PendingScreen, 'P5b'). The real users are SwipeDeck (feed), LikedCardScreen, BagCardScreen and ClosetPieceScreen, the last three through FlippableProductCard. S-39 'Store deck · Zara' is a Phase B screen that has to be built and should reuse the card.
  - Evidence: app-expo/src/features/stores/screens/StoresScreen.tsx:4-8 returns `<PendingScreen … phase: 'P5b (filters and stores)'>`; grep shows ProductCardFront/FlippableProductCard only in SwipeDeck.tsx:53,214, LikedCardScreen.tsx:100, BagCardScreen.tsx:155, ClosetPieceScreen.tsx:109
- **Shared (card front, change 3)** [wrong] Every query that fills a CardProduct has to add the new fields: feed.ts, liked.ts, likedCard.ts, bag.ts, bagCard.ts, closet.ts.
  - Corrected: cart/api/bag.ts does not fill a CardProduct. Its BagCart product has no `variants`, and it never reaches the card front: the bag card loads its product through bagCard.ts. liked.ts feeds the LikedItem grid tiles, not the card front. The queries behind the card front, which need rating and sizeChart, are feed.ts, likedCard.ts, bagCard.ts and closet.ts.
  - Evidence: app-expo/src/features/cart/api/bag.ts:26-41 (product without variants); BagCardScreen.tsx:105 `useBagCard(line.product.id)`; liked/components/LikedItem.tsx:7-10 (the tile uses CardProduct only for brandLine, priceLine and photos)
- **S-10 (change 1)** [wrong] The coins image is a stack of gold coins. It is in no asset folder. Export it from Penpot shape b52a743b-…-1937c0a047f6 (32x24) at @2x and @3x.
  - Corrected: Today's app (app/) has a 512x512 coin.png that looks like the same two-coins-with-sparkles art (check before reusing). Its RewardBadge draws it in the top-bar coins counter. The Penpot shape's fill is only a 75x57 PNG named 'coin', so an @3x export (96x72) would be scaled up. Use the 512px original instead. The old RewardBadge also hides itself when the user has no name, i.e. for guests. That is a precedent for the open guest-coins risk.
  - Evidence: app/src/assets/images/coin.png (512x512); app/src/components/RewardBadge.jsx:62 `require('../assets/images/coin.png')`, :40 `if (!user?.name) return null;`; Penpot shape b52a743b-8e21-8095-8009-1937c0a047f6 fillImage {name:'coin', width:75, height:57}
- **S-19** [unsupported] Risk: slates cached before the update lack rating and sizeChart. coreApi: rating and MRP on cards already saved on the phone only if the cached slate was fetched with the new fields.
  - Corrected: The phone never caches slates. fetchSlate uses fetchPolicy 'no-cache', and cards live only in the deck controller's memory. Only swipes are kept, in SQLite. An app or OTA update restarts the JS, so every card after the update comes from the new query. What actually needs handling is Core returning null for rating (under 3 reviews) and for sizeChart (scraped items, or no chart).
  - Evidence: app-expo/src/features/feed/api/feed.ts:50 `fetchPolicy: 'no-cache'` and its comment 'Never cached'; deckController.ts:122-135 (cards kept in memory); swipe-events/repository.ts:3 (SQLite holds swipes only)
- **S-11, S-14 (change 4)** [missed] Change 4 (dark mode) is listed only for S-10, S-12, S-13 and S-19.
  - Corrected: Page 02 also has dark versions of S-11 (Discover · Men) and S-14 (Size picked). Both need a Phase C entry. Their values follow S-10's dark top bar, filter row and tab bar, and the card front stays unchanged.
  - Evidence: Penpot page '02 · Dark mode' contains 'S-11 · Discover · Men' and 'S-14 · Size picked'
- **S-10, S-11, S-19 (copy changes)** [missed] Copy changes: discover.woman/man to WOMEN/MEN, and the new deck.offline text (listed as en.json edits only).
  - Corrected: Hidden test dependencies. The shared test helper findDiscover() finds the Discover screen by its 'WOMAN' tab, and 4 files use it. DiscoverHeader.test asserts the 'WOMAN' and 'MAN' tabs, and DeckScreen.test asserts the old offline sentence. The rename and the new copy break these tests unless they change too.
  - Evidence: app-expo/src/test/discover.ts:8 `screen.findByRole('tab', { name: 'WOMAN' })` (grep: 4 files use findDiscover); src/features/feed/__tests__/DiscoverHeader.test.tsx:32-34; src/features/feed/__tests__/DeckScreen.test.tsx:322
- **S-13 (shared card faces)** [missed] Card faces: add a third face (size guide); swiping stays off while either back shows (SwipeDeck.tsx:133).
  - Corrected: FlippableProductCard's API is a boolean (`flipped: boolean`, `onFlip(toBack: boolean)`), and four callers hold that state. A third face means changing the prop to a face value in all four: SwipeDeck TopCard, LikedCardScreen, BagCardScreen and ClosetPieceScreen. SwipeDeck must treat the size-guide face as flipped in more places than the pan gesture: the screen-reader swipe actions and the accessibility hint also switch on it.
  - Evidence: app-expo/src/ui/patterns/FlippableProductCard.tsx:14-15; SwipeDeck.tsx:94, 133, 178, 200-210, 218-219; LikedCardScreen.tsx:48,104-105; BagCardScreen.tsx:108,160-161; ClosetPieceScreen.tsx:38,113-114
- **S-12 (coreApi, reviews)** [missed] Reviews: photos, first name, text: available (productReviews / PublishedReview).
  - Corrected: Core has it, but app-expo has no operation for productReviews, feedFilterOptions, Product.rating or Product.sizeChart; grep finds none outside generated code. New queries are needed in products/api and feed/api. PublishedReview.authorFirstName is nullable, but the design always shows a name, so a fallback is needed. Core has no photos-only query, so the photo row means flattening photoUrls across a page of reviews (20 by default, at most 50). ProductDetailsBody and architecture.md:45 both still say Core has no reviews.
  - Evidence: shazlo-server/schema.graphql:427 `authorFirstName: String`; shazlo-server/shazlo/reviews/graphql.py:102-103 ('20 a page by default (at most 50). Guests may read them.'); grep of app-expo/src for productReviews|feedFilterOptions|sizeChart|rating finds only comments; app-expo/docs/architecture.md:45
- **S-10 (change 1)** [wrong] Coins pill placement: its left edge is 19 past MEN's text and its right edge 6 before the profile hit box.
  - Corrected: The pill starts 25 past MEN's text (the text ends at x242) and 19 past MEN's 46-wide hit box (which ends at x248). The 6 to the profile box is right.
  - Evidence: Penpot S-10: MEN text x206 w36; 'MEN → S-11' board x202 w46; 'Mystery coins → S-15' board x267 w63; 'Profile → S-40' x336
