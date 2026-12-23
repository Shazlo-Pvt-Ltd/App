# bag

## Group findings

Bag and checkout group (S-28 to S-34). Repo root: C:/Users/Aryan's LOQ/Desktop/Projects/App. Nothing was edited and the Penpot file was only read. For about 15 minutes the Penpot plugin reported that its tab was suspended, then it came back. All seven light boards were exported and measured after that. Dark boards on page "02 · Dark mode" were not read; change 4 belongs to phase C.

STATUS SUMMARY
All seven screens exist in app-expo. S-28, S-29 and S-30 need real work. S-31 to S-34 differ only in type sizes, a few shades and one navigation path (Change goes to Addresses).

1. Change 8 (sold out in the bag) is partly built. The app has a red ring, a dimmed photo, a SOLD OUT badge, a sold-out line, a "Not included" pill, a top banner and a blocked checkout bar. The design changes almost every detail:
   - A #F5F5F7 cover at 70% over the whole card.
   - A 2px #C2413B border. The app uses colors.soldOut #E8605A at 1.5px; that colour does not appear anywhere in the design.
   - A centred 72x20 pill badge.
   - "Size: S · not available".
   - No banner, no "Not included" pill, and the price is not struck.
   - Size chips stay on the card, so the shopper can fix the line by picking an in-stock size (S-28 to S-29).
   - The bar reads "Pick a size for N item(s)".
   - The subtotal leaves out sold-out lines.

2. Changing a line's size in the bag is the biggest gap.
   - It reverses the 2026-12-16 decision that sizes in the bag are read-only (p3-report.md:43). The user must confirm.
   - Core has no mutation for it. schema.graphql has only cartAdd(variantId, quantity), cartSetQuantity(lineId, quantity) and cartRemove(lineId).
   - Doing it on the app side takes two calls that are not atomic, and the order of the calls matters:
     - cartAdd merges into a line that already exists and caps the quantity at 20 (services.py:67-84).
     - cartAdd refuses a new line with cart_full when the cart already has MAX_LINES lines.
     - Removing first can lose the piece if the add then fails. (Solved in the app: it adds first and removes after, so at worst the bag holds both sizes and says so with bag.changeBoth.)
   - Recommendation: a Core mutation cartSetVariant(lineId, variantId): Cart!.

3. Core's Cart.subtotalPaise includes sold-out lines (shazlo/orders/selectors.py:54). The design's ₹6,149 leaves them out. The app's rule is that every figure comes from Core, so either Core adds an in-stock subtotal or the user accepts an app-side sum.

4. The bag line layout in the design has:
   - No quantity stepper.
   - No MRP, % off or "each" price.
   - A Size guide link on every line.
   
   The app has the stepper (1 to 5) and the MRP row. Dropping them is a product decision for the user.

5. To draw the chips, BagCart (features/cart/api/bag.ts:13-44) must also ask for product { variants { id size inStock pricePaise mrpPaise } }. Core has Product.variants.

6. Change 3 on S-30: the MRP and % off are already on the card (ProductCardFront.tsx:161-171). The rating row is missing (left out on purpose at ProductCardFront.tsx:35).
   - Core has Product.rating: Rating { average: Float!, count: Int! }, which can be null.
   - Build the row once in the shared ProductCardFront, together with the S-10 group, and add rating { average count } to every card query, BAG_CARD included (features/cart/api/bagCard.ts:7-34).
   - Row: "4.3" 13/600 white, 5 gap, a 14px golden star #FAB62A, 5 gap, "|" 13/400 white at 55%, 5 gap, "612 reviews" 13/500 white. Right-aligned above the MRP row. Hidden when the rating is null or the count is 0.

7. Shared look in this group. App values are in brackets.
   - Back button: 24 chevron in a 40x40 box at x8 y18; title at x56. (48 box)
   - Page titles: 26/700, letter-spacing -0.4, for Addresses, New address and Order placed; 28/700 for Review your order; 30/700, -0.4, for My Bag. (title variant 24/600, display 30/700 -0.6)
   - Primary CTA: 358x54, radius 12, #143A5E, label 16/600 white, 24 from the bottom. Outline CTA: 52 high, 1px #C7C7CC, radius 12, label 16/600 #111111. (Button primitive: 52 high, label 15/600)
   - No divider above the footers. (borderTop on Review, Addresses and Address form)
   - Body text is one step larger: 15 where the app uses 14, 14 where it uses 13.
   - Box borders #EFEFF2. (colors.border #ECECEF; #EFEFF2 exists only as tabBorder)
   - Chip border #D1D1D6. (exists only as sheetHandle; add a chip-border token)
   - Pale navy #E7EFF6 is used for the chosen chip, the Default pill and the closet pill. (closetPill; the Default pill uses brandSoft #EEF2F6)

8. Flows that differ:
   - S-31 Change opens S-32 Addresses, the same screen as Profile's. The app opens its own pick screen, "Delivery address" (features/addresses/screens/AddressPickScreen.tsx). How a shopper picks an address on Addresses is not drawn.
   - S-30 shows the tab bar. The app's /bag/[lineId] is a stack screen with no tabs.
   - On S-30 no size chip is chosen ahead of time. The app marks the line's size.

9. In this group Core lacks only the size-change mutation and the in-stock subtotal. Every checkout, address and order operation exists.

## S-28 · My Bag (a size sold out) — needs-changes

**Route:** /(tabs)/cart

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/(tabs)/cart.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/cart/screens/CartScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/cart/components/BagItem.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/cart/api/bag.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/tokens/colors.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/i18n/en.json

### Changes
- **Change 8** (in app: partly). Evidence: BagItem.tsx:40 soldOut = variant.inStock === false. :185 cardSoldOut is borderWidth 1.5 in colors.soldOut #E8605A (colors.ts:51). :187 dims only the photo, to 0.55. :68-72 and :188-198 put a SOLD OUT strip at the bottom of the photo (radius 6, #E8605A, 11/700). :84-87 strikes the price. :104-107 shows a 'Not included' pill. :139-141 shows 'Size {{size}} just sold out.' at 13/600. CartScreen.tsx:154-162 shows a top banner. :188-191 shows a blocked bar 'Sort out N sold-out items to check out' (#E5E5EA, 54 high, radius 14). Nowhere can a sold-out line be fixed by picking another size: the size is read-only text (BagItem.tsx:33-34, 139-147).
  - Build: Rebuild the sold-out line to the design.
1. Remove the banner (CartScreen.tsx:154-162), the 'Not included' pill and the struck price.
2. Lay a full-card cover over the card: #F5F5F7 at 70%, radius 16.
3. Draw a 2px #C2413B border on top (radius 16), using soldOutText or a new soldOutBorder token.
4. Above the cover, keep at full strength: the SOLD OUT pill (72x20, radius 10, fill #C2413B, 10/700 white, letter-spacing 0.8, centred on the photo both ways), the line 'Size: S · not available' (14/600 #C2413B, replacing 'Size: S'), the remove X, and tappable in-stock chips.
5. The chosen sold-out chip is dashed and struck.
6. Picking an in-stock chip changes the line's size (needs Core; see coreApi) and moves to the S-29 state.
7. Footer: subtotal of in-stock lines only. Blocked bar 358x50, radius 12, #E5E5EA, label 'Pick a size for 1 item' / 'Pick a size for N items' at 15/600 #4A4A50.
8. Keep a live-region announcement in place of the banner.
9. Keep 'This piece just sold out.' for a piece with no size left (not drawn).

### Other differences
- [major] Size chips on every line — design: Chips 38x32, radius 8, 6 apart, under 'Size: M'. A chip is tapped to change the line's size. — app: Read-only 'Size: M' text (BagItem.tsx:139-147). Decided 2026-12-16 that sizes in the bag are read-only.
- [major] Quantity stepper — design: None. A line shows only its price. — app: A − n + stepper, 1 to 5 (BagItem.tsx:108-135).
- [major] MRP, % off and 'each' on bag lines — design: Not shown: only '₹1,799' at 17/600. — app: Line total plus struck MRP, % off and '₹x each' (BagItem.tsx:89-102).
- [major] Size guide link per line — design: 'Size guide' at 14/500 #143A5E, underlined, left of Move to closet. Goes to S-13. — app: Absent (BagItem.tsx:33-34).
- [major] Subtotal — design: ₹6,149: in-stock lines only (1,799 + 4,350). — app: Core's subtotalPaise, which includes sold-out lines (CartScreen.tsx:185; p3-report.md:45).
- [major] Sold-out banner above the list — design: None. — app: Banner on #FDECEB, radius 14 (CartScreen.tsx:154-162).
- [major] Blocked bar copy — design: 'Pick a size for 1 item' — app: 'Sort out 1 sold-out item to check out' (en.json bag.blockedSoldOut).
- [minor] Sold-out styling — design: 2px #C2413B border. Whole card greyed by a #F5F5F7 70% cover. Badge centred, 72x20, radius 10, #C2413B, 10/700. Message 'Size: S · not available' 14/600. — app: 1.5px #E8605A border. Photo at 55% only. Bottom strip radius 6, #E8605A, 11/700. Message 'Size S just sold out.' 13/600.
- [minor] Card metrics — design: Radius 16, 10 apart, photo radius 12, brand 16/600, title 15/400 #6B6B72, price 17/600, size 14/400 #4A4A50. — app: Radius 18, 8 apart, photo radius 14, brand 15/600, title 14, price 16/600, size 13.
- [minor] Move to closet pill — design: 136x32, radius 16, #E7EFF6, bookmark 15 (stroke 1.8), 6 gap, 14/500 #143A5E. At card-relative x198 y138, 8 right of Size guide. — app: 34 high, 13/500, pushed to the bottom with marginTop auto (BagItem.tsx:232-245).
- [minor] Remove X — design: 20px X (stroke 1.8) in a 36x36 box at card-relative 326,8. — app: 44x44 box at top 4, right 4. Keep 44 for touch.
- [minor] Header and footer — design: Title 30/700, letter-spacing -0.4, at y26. Subtotal 16/400 and 16/600. Bar 50 high, radius 12, 16 side margin. — app: Display 30/700, -0.6, paddingTop 20. Subtotal 15. Bar 54 high, radius 14, 20 padding (CartScreen.tsx:238-284).

### Specs

Board 390x844 on #F5F5F7. Tab bar at y772, 72 high, white, 1px #EFEFF2 top line: Discover, Closets, Stores, Liked, Bag (bag badge '3').
HEADER: 'My Bag' Inter 30/700, line-height 1.2, letter-spacing -0.4, #111111 at x20 y26. '3 items' 14/400 #6B6B72, right-aligned to x370 at y40.
CARDS: x12, w366, h178, 10 apart (first at y68). White, radius 16, padding 10.
- Photo 96x143, radius 12, at 10,10. Tapping it opens S-30.
- Text column at card x120 (14 gap after the photo):
  - Brand 16/600 #111111, 14 from the top.
  - Title 15/400 #6B6B72, at +20.
  - Price 17/600 #111111, at +40. Price only: no stepper, no MRP. (The app adds a stepper beside the price by the user's decision of 2026-12-22: 30 circles, 1 to 5.)
  - 'Size: M' 14/400 #4A4A50, 80 from the card top.
- Chips 98 from the card top: 38x32, radius 8, 6 apart.
  - Normal: white, 1px #D1D1D6, label 14/400 #111111.
  - Chosen: fill #E7EFF6, 2px #143A5E, label 14/700 #143A5E.
  - Sold-out size: 1px dashed #D1D1D6, label 14/400 #8A8A90, struck.
- Bottom row, 138 from the card top:
  - 'Size guide' 14/500 #143A5E, underlined (text at +148).
  - 8 gap, then the 'Move to closet' pill: 136x32, radius 16, #E7EFF6, bookmark icon 15 (stroke 1.8, #143A5E), 6 gap, 14/500 #143A5E.
- Remove: X 20 (stroke 1.8, #111111) centred in a 36x36 box at card-relative 326,8.
SOLD-OUT LINE: the normal card, then a #F5F5F7 cover at 70% opacity over the whole card (radius 16), then a 2px #C2413B border, radius 16. Above the cover, at full strength:
- SOLD OUT pill: 72x20, radius 10, #C2413B, 'SOLD OUT' 10/700 #FFFFFF, letter-spacing 0.8, centred on the photo.
- 'Size: S · not available' 14/600 #C2413B, in place of 'Size: S'.
- The X.
- Hotspots on the in-stock chips: 'Pick M' goes to S-29.
The chosen sold-out chip S is dashed and struck. The price stays unstruck under the cover.
FOOTER:
- 'Subtotal' 16/400 #4A4A50 at x20 y684. '₹6,149' 16/600 #111111, right-aligned to x370.
- Bar at x16 y706, 358x50, radius 12, fill #E5E5EA, 'Pick a size for 1 item' 15/600 #4A4A50, centred, not pressable.
- 16 between the bar and the tab bar.
COPY: My Bag; 3 items; Bonkers Corner / Grey Muse Casual Shirt / ₹1,799; Zara / Black Long Blazer / ₹4,350; Marks & Spencer / Harper Supersoft Cardigan / ₹1,199; Size: M; Size guide; Move to closet; SOLD OUT; Size: S · not available; Subtotal; ₹6,149; Pick a size for 1 item.

### Core API
- Load the bag — yes — Query.cart: Cart! { lines: [CartLine!]!, subtotalPaise: Int! }
- Every size of a line's piece, for the chips — yes — CartLine.product: Product! -> Product.variants: [Variant!]! { id size pricePaise mrpPaise inStock }. Not yet in the BagCart fragment (bag.ts:13-44).
- Change a line's size (pick M) — no — There is no cartSetVariant. Only cartAdd(variantId: UUID!, quantity: Int!): Cart!, cartSetQuantity(lineId, quantity) and cartRemove(lineId: UUID!): Cart!. Ask Core for cartSetVariant(lineId: UUID!, variantId: UUID!): Cart!
- Subtotal of in-stock lines only — no — Cart.subtotalPaise sums every line, sold-out ones included (shazlo/orders/selectors.py:54).
- Move to closet — yes — closetAddItem(closetIds: [UUID!]!, productId: UUID!): [Closet!]!, then cartRemove(lineId)
- Size guide (S-13) — yes — Product.sizeChart: SizeChart { sizeGroup unit columns rows { size values } photoUrl }
- Remove — yes — cartRemove(lineId: UUID!): Cart!

### Risks
- Reverses the 2026-12-16 decision that bag sizes are read-only (p3-report.md:43, 65). The user must confirm.
- Without a Core mutation, a size change takes two calls that are not atomic:
- cartAdd merges into an existing line and caps the quantity at 20 (services.py:67-84).
- cartAdd fails with cart_full when the cart already has MAX_LINES lines.
- Removing first can lose the piece if the add then fails. Solved: the app adds first and removes after, so at worst the bag holds both sizes and says so with bag.changeBoth ('Both sizes of {{title}} are in your bag. Remove the one you do not want.').
- A subtotal without sold-out lines either breaks the rule that every figure comes from Core or needs a Core change.
- Dropping the quantity stepper takes away the only way to change quantity (Core allows up to 20). Confirm with the user.
- Pieces with more than 4 sizes: four 38px chips fill the column (182 of about 226 dp), so chips must wrap and the card grows past 178.
- No copy is drawn for a piece with no in-stock size at all: picking a size cannot fix it. Handled: for lines no size can fix, the bar reads 'Remove N sold-out item(s) to check out' (bag.removeSoldOut_one / _other).
- Every line now loads all of its product's variants, so the cache shape changes. Rerun codegen.

## S-29 · My Bag · ready — needs-changes

**Route:** /(tabs)/cart

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/cart/screens/CartScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/cart/components/BagItem.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/(tabs)/cart.tsx

### Changes
- **Change 8** (in app: no). Evidence: The state after the fix: the sold-out line got an in-stock size and checkout opened. The app cannot change a line's size (BagItem.tsx:33-34). Its only way out of the blocked state is removing the line (en.json bag.soldOutBody 'Tap ✕ to remove it, then check out.').
  - Build: When a size change succeeds and the cart has no sold-out line, the line returns to the normal card with the new size chosen. Its old sold-out size stays dashed and struck. The bar becomes the navy Checkout button, its label carrying Core's subtotal.

### Other differences
- [major] Checkout label — design: 'Checkout · ₹7,348' (the subtotal in the label) — app: 'Checkout' (CartScreen.tsx:198, en.json bag.checkout)
- [minor] Checkout bar — design: x16 y706, 358x50, radius 12, #143A5E, 16/600 #FFFFFF — app: 54 high, radius 14, 20 side padding (CartScreen.tsx:262-275)
- [minor] Subtotal row — design: 16/400 #4A4A50 and 16/600 #111111, 2 above the bar — app: 15, 10 gap

### Specs

Same board and metrics as S-28, with the third line now normal: Marks & Spencer / Harper Supersoft Cardigan / ₹1,199, 'Size: M'. Its chips: S dashed and struck (sold out), M chosen (fill #E7EFF6, 2px #143A5E, 14/700 #143A5E), L and XL normal. No cover and no red border.
FOOTER: 'Subtotal' 16/400 #4A4A50 at x20 y684; '₹7,348' 16/600 #111111, right-aligned to x370.
Button at x16 y706: 358x50, radius 12, fill #143A5E, label 'Checkout · ₹7,348' 16/600 #FFFFFF, centred. Opens S-31.
Tab bar as on S-28.

### Core API
- Subtotal for the label — yes — Cart.subtotalPaise: Int! (equals the design once no line is sold out)
- Size change that unblocks checkout — no — No cartSetVariant. See S-28.

### Risks
- The label total is the bag subtotal, not the checkout total: delivery is added on S-31. Users may read '₹7,348' as the final price.
- While a quantity or size change is on its way the subtotal is out of date, so the label needs the same dimmed 'updating' state the subtotal has (CartScreen.tsx:181-186).

## S-30 · Piece in the bag — needs-changes

**Route:** /bag/[lineId]

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/bag/[lineId].tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/cart/screens/BagCardScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/cart/api/bagCard.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/ProductCardFront.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/FlippableProductCard.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/productDisplay.ts

### Changes
- **Change 3** (in app: partly). Evidence: Original price and % off are already drawn: ProductCardFront.tsx:161-171 (13/400 white at 70%, struck; % off 13/700 colors.accent #FAB62A; price 30/600, letter-spacing -0.8). The rating is left out on purpose (ProductCardFront.tsx:35; BagCardScreen.tsx:32). BAG_CARD does not ask for rating (bagCard.ts:7-34).
  - Build: Add rating { average count } to BAG_CARD and to the shared CardProduct type.
In ProductCardFront's right-hand column, above the MRP row, add a right-aligned row:
- average with one decimal ('4.3') 13/600 #FFFFFF
- 5 gap, golden star 14x14 filled #FAB62A
- 5 gap, '|' 13/400 #FFFFFF at 55%
- 5 gap, '{n} reviews' 13/500 #FFFFFF ('1 review' when n is 1)
Gaps: rating to MRP about 5, MRP to price about 4. Hide the row when rating is null or count is 0.
The component is shared with S-10, S-11, S-14, S-19, S-25 and S-39: build it once.

### Other differences
- [major] Chosen size on the card — design: No chip chosen (the line is M, but M is not marked). Tapping a size opens S-14 'Size picked'. — app: The line's size is chosen (BagCardScreen.tsx:157). Picking another offers 'Add size X' (BagCardScreen.tsx:196-205; decided 2026-12-17).
- [major] Size guide link on the card — design: 'Size guide' 13/600 white, underlined, right-aligned on the chips row. Opens S-13. — app: Absent (ProductCardFront.tsx:35)
- [major] Brand line — design: No brand on the card: only the name, 17/500, line-height 1.25, white, 2 lines — app: Uppercase brand 12/700, letter-spacing 1.2, at 85% (ProductCardFront.tsx:153-155, 268-275)
- [major] Tab bar — design: Tab bar shown at y772 — app: /bag/[lineId] is a stack route outside (tabs), so no tab bar
- [major] Card construction — design: #111111 base, photo 358x475 at the top, a 101-high fade on the photo's bottom edge, an info shade over the bottom 227. Card fixed at 358x624, y72. — app: Full-bleed photo with a gradient overlay (padding top 90). Card is flex: 1 (ProductCardFront.tsx:105-110, 229-238).
- [minor] Header — design: Back chevron 24 in a 40x40 box at x8 y16. 'My Bag' 18/600 at x46 y22. — app: 60 high bar, 44 back box, 'My Bag' 17/600 (BagCardScreen.tsx:274-285)
- [minor] Action buttons — design: Two outline buttons 174x46, 10 apart, radius 12, 1px #C7C7CC, 16/600 #111111, bookmark 18 + 8 gap. 15 below the card. — app: 48 high, radius 14, 15/600, padding top 14 (BagCardScreen.tsx:295-308)
- [minor] Stale comment — design: Share icon shown — app: BagCardScreen.tsx:32 says Share is left out, but ProductCardFront shows it when shareUrl exists and BAG_CARD asks for shareUrl

### Specs

Board on white. Back chevron 24 #111111 in a 40x40 box at x8 y16. 'My Bag' 18/600, line-height 1.2, #111111 at x46 y22.
CARD at x16 y72, 358x624, radius 22, shadow 0 10 28 rgba(17,17,17,0.12), base #111111.
- Photo: 358x475, cover, at the top.
- Photo fade: 358x101 at card y375, #111111 from 0% to 100%.
- Info shade: from card y397 to the bottom (227 high), black 0% to 50% at 45% to 84%.
- Progress segments: 4 of 80x3, radius 2, 4 apart, 10 from the top, 14 from the sides. Current rgba(17,17,17,.75), others .16.
- Share (arrow) 26 in a 44 box at card 10,22. Details (i) 28 in a 44 box at card right 10, top 20.
- Chips at card y490: 34x30 (XL 36), radius 15, 1px white at 75%, 12/500 white, 6 apart. Sold-out XL at 45% opacity, 12/600, struck. None chosen.
- 'Size guide' 13/600 white, underlined, right-aligned to the card's inner right (18), same row as the chips.
- Right column, right-aligned to x356:
  - Rating row at y607: '4.3' 13/600 white, star 14 #FAB62A, '|' 13/400 white at 55%, '612 reviews' 13/500 white, 5 between each.
  - MRP row at y628: '₹2,499' 13/400 white at 70%, struck, 6 gap, '28% off' 13/700 #FAB62A.
  - Price at y648: '₹1,799' 30/600, line-height 1, letter-spacing -0.8, white.
- Left: 'Grey Muse Casual Shirt' 17/500, line-height 1.25, white, about 167 wide, 2 lines at y636-679.
- Card padding 18 at the sides and bottom.
ACTIONS at y711:
- 'Move to closet': x16, 174x46, white, 1px #C7C7CC, radius 12. Bookmark 18 #111111 + 8 gap + 16/600 #111111. Opens S-17.
- 'Remove': x200, same box, 16/600 #111111, centred. Goes back.
Tab bar at y772.

### Core API
- Rating and review count — yes — Product.rating: Rating { average: Float!, count: Int! } (nullable)
- Price, MRP, sizes, photos — yes — Query.product(id: UUID!): Product -> variants { pricePaise mrpPaise inStock size }, images, shareUrl
- Size guide — yes — Product.sizeChart: SizeChart
- Remove and Move to closet — yes — cartRemove(lineId: UUID!): Cart!; closetAddItem(closetIds: [UUID!]!, productId: UUID!): [Closet!]!

### Risks
- ProductCardFront is shared, so the rating row, the removed brand line and the new card construction change Discover, Liked, closets and product pages too. Coordinate with the S-10 change-3 group.
- Product.rating can be null. Older Core databases lacked the catalog.0014_product_rating migration (p4-report.md:39).
- Not choosing the line's size goes against the 'Add size X' flow decided 2026-12-17. What tapping a size here does (S-14 'Size picked') must be agreed: add another line or change this one.
- Showing the tab bar means moving /bag/[lineId] into a stack inside the Bag tab.

## S-31 · Review your order — needs-changes

**Route:** /checkout/review

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/checkout/review.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/checkout/address.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/checkout/screens/CheckoutReviewScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/addresses/screens/AddressPickScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/primitives/Button.tsx

### Changes

### Other differences
- [major] Where Change goes — design: S-32 Addresses, the same screen as Profile's — app: Its own 'Delivery address' pick screen with radios (app/checkout/review.tsx:22-24 -> /checkout/address; AddressPickScreen.tsx; p4-report.md:47 'no design')
- [minor] Title and back — design: 'Review your order' 28/700, letter-spacing -0.4, at x56 y22. Back box 40 at x8 y18. — app: 30/700, -0.6. 48 box (CheckoutReviewScreen.tsx:359-368)
- [minor] Change link — design: Pencil 15 (stroke 1.8) + 5 gap + 'Change' 14/600 — app: create-outline 16 + 13/600 (CheckoutReviewScreen.tsx:241-242, 383-384)
- [minor] Address card text — design: Line 15/400 #4A4A50. Detail 14/400 #6B6B72. Card 96 high, padding 16. — app: 14 and 13, padding 15 (CheckoutReviewScreen.tsx:385-388)
- [minor] Radios — design: 20 box. On: 17 ring with 2px #111111 and a 9 dot. Off: 1.5px #C7C7CC. Label 15/400. 52 pitch. — app: 18. On: border 5. Off: #AEAEB2. Label 14 (CheckoutReviewScreen.tsx:391-394)
- [minor] Order box — design: Border #EFEFF2. Head 12/600 #6B6B72. Lines 15/400 and 15/600. Delivery 14/400 #4A4A50. 'Total' 16/700. Amount 24/700. — app: Border #ECECEF. Head 11/700, letter-spacing 0.2. Lines 14. Delivery 13. Total 16/600. Amount 22/600 (CheckoutReviewScreen.tsx:395-411)
- [minor] Hold note — design: Clock 16 #6B6B72. Text 14/400, line-height 1.4, #6B6B72. — app: time-outline in #4A4A50. 13 with line-height 17.5 (CheckoutReviewScreen.tsx:306-309, 412-414)
- [minor] Footer — design: Place order 358x54, radius 12, 16/600, 24 from the bottom. No divider. — app: Button 52, 15/600, footer with a borderTop (CheckoutReviewScreen.tsx:419-426)

### Specs

White board. Back chevron 24 in a 40x40 box at x8 y18. 'Review your order' 28/700, line-height 1.2, letter-spacing -0.4, #111111 at x56 y22.
DELIVER TO:
- 'Deliver to' 19/600 #111111 at x16 y84.
- 'Change' at x296 y82 (81x26 hit area): pencil 15 (stroke 1.8, #111111), 5 gap, 'Change' 14/600 #111111. Opens S-32.
- Address card: x16 y120, 358x96, white, 2px inside #143A5E, radius 12, padding 16.
  - 'Riya Shah' 16/600 #111111
  - '12 Satellite Road, Ahmedabad 380015' 15/400 #4A4A50 at y160
  - 'Near Iscon Mall · +91 98765 43210' 14/400 #6B6B72 at y183
PAY ON DELIVERY:
- 'Pay on delivery' 19/600 at x16 y236.
- Radios at y280 and y332, 20x20. On: 17 ring, 2px #111111, 9 dot #111111. Off: 17 ring, 1.5px #C7C7CC.
- Labels 15/400 #111111 at x46: 'Cash on delivery', 'UPI on delivery'.
ORDER BOX: x16 y382, 358x174, 1px inside #EFEFF2, radius 12, padding 16.
- 'Kalki Studio · 1 delivery' 12/600 #6B6B72
- Rows at y422 and y448, 15/400 #111111 with the price right-aligned at 15/600: 'Denim Boyfriend Shorts · M × 1' ₹999; 'Ajrakh Block-Print Kurta · L × 1' ₹2,550
- 1px #EFEFF2 divider at y476
- 'Delivery' and 'Free' 14/400 #4A4A50 at y488
- 'Total' 16/700 #111111 and '₹3,549' 24/700 #111111, bottom-aligned at y510-539
NOTE at y572: clock 16 (stroke 1.8, #6B6B72) at x16. Text at x40, width 320, 14/400, line-height 1.4, #6B6B72: 'Prices and delivery are confirmed by Shazlo and held for 30 minutes.'
CTA: 'Place order · ₹3,549' at x16 y766, 358x54, #143A5E, radius 12, 16/600 #FFFFFF. Opens S-34. No divider above it.

### Core API
- Quote and hold — yes — checkoutStart(input: CheckoutStartInput! { addressId paymentMethod note }, idempotencyKey: String!): CheckoutAttempt! { lines groups totalPaise deliveryAddress expiresAt }
- Place order — yes — checkoutConfirm(attemptId: UUID!): CheckoutConfirmPayload!
- Ways to pay on delivery — yes — PublicConfig.paymentMethods: [PaymentMethod!]! (COD, UPI_ON_DELIVERY)
- Saved addresses for Change — yes — Query.addresses: [Address!]!
- Reconcile, stop — yes — checkoutAttempt(id), checkoutAttemptByKey(idempotencyKey), checkoutCancel(attemptId)

### Risks
- Sending Change to Addresses needs a select mode on that screen (tap a card to deliver there, then go back to the review). The design does not draw it, so ask the user whether to keep the app's pick screen.
- Edit and Delete would then be reachable from checkout. Deleting the address under review must re-quote (handled today as addressGone).

## S-32 · Addresses — needs-changes

**Route:** /addresses

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/addresses/index.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/addresses/screens/AddressListScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/addresses/domain/addressLines.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/addresses/screens/AddressPickScreen.tsx

### Changes

### Other differences
- [major] Opened from checkout — design: 'Saved addresses, from checkout or Profile'. Change on S-31 opens this screen. — app: Only from Profile. Checkout uses AddressPickScreen (app/checkout/address.tsx).
- [minor] Title and back — design: 'Addresses' 26/700, letter-spacing -0.4. Back box 40. — app: Title variant 24/600, -0.3. 48 box (AddressListScreen.tsx:131, 232-234)
- [minor] Label and Default pill — design: Label 12/600 #6B6B72. Pill 22 high, radius 11, #E7EFF6, 'Default' 13/600 #143A5E, about 9 horizontal padding. — app: Label 11/700, letter-spacing 0.2. Pill on brandSoft #EEF2F6, 12/600 brandDeep #103C64 (AddressListScreen.tsx:250-259)
- [minor] Edit and Delete icons — design: 20 in 36x36 boxes, 10 apart — app: 24 in 48x48 (AddressListScreen.tsx:261)
- [minor] Text sizes — design: Address 15/400, line-height 1.2. Phone 14. 'Make default' 15/400, underlined. — app: 14 with line-height 19.6; phone 13; Make default 14 (AddressListScreen.tsx:263-271)
- [minor] Borders and info — design: Other cards 1px #EFEFF2. Info icon 14. Text 13/400, line-height 1.4, #6B6B72. — app: #ECECEF. Icon 16.
- [minor] Footer — design: 'Add a new address' 358x54, radius 12, + icon 18, 8 gap, 16/600. No divider. — app: Button 52, 15/600, footer borderTop (AddressListScreen.tsx:276-282)

### Specs

White board. Back 40x40 at x8 y18. 'Addresses' 26/700, line-height 1.2, letter-spacing -0.4, #111111 at x56 y22.
CARDS at x16, 358 wide, 14 apart. Card 1 at y72, 166 high; card 2 at y252, 202 high. White, radius 12, padding 16 (text at x32). The default card has a 2px #143A5E ring; the others 1px #EFEFF2.
Top row, 20 from the card top:
- Label 'Home' or 'Work' 12/600 #6B6B72.
- Default pill 5 after the label: 64x22, radius 11, #E7EFF6, 'Default' 13/600 #143A5E.
- Edit (pencil 20) and Delete (trash 20), #111111, in 36x36 boxes at card-relative x248 and x294, y10. Edit opens S-33.
Below it:
- Name 'Riya Shah' 16/600 #111111 at +50
- Two lines 15/400 #4A4A50 at +76 and +96: '12 Satellite Road, near Iscon Mall' / 'Ahmedabad, Gujarat 380015'
- Phone '+91 98765 43210' 14/400 #6B6B72 at +120
- Non-default cards: 'Make default' 15/400 #111111, underlined, at +152
INFO at y474 (20 below the last card): (i) icon 14 #6B6B72 at x16. Text at x34, width 330, 13/400, line-height 1.4, #6B6B72: 'We deliver across Ahmedabad. We check your pincode when you save.'
CTA at x16 y766: 358x54, #143A5E, radius 12. '+' 18 white, 8 gap, 'Add a new address' 16/600 #FFFFFF. Opens S-33.

### Core API
- List — yes — Query.addresses: [Address!]! { id recipientName phone line1 line2 landmark city state pincode isDefault label }
- Make default — yes — addressSave(input: AddressInput! { id, isDefault: true, ... }): Address!
- Delete — yes — addressDelete(id: UUID!): Boolean!

### Risks
- Merging the pick screen into this one adds a select mode. The radio and chosen ring of AddressPickScreen have no design.

## S-33 · New address — needs-changes

**Route:** /addresses/edit

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/addresses/edit.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/addresses/screens/AddressEditScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/primitives/TextField.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/primitives/Checkbox.tsx

### Changes

### Other differences
- [major] Save as Home / Work / Other chips — design: Not in the design — app: Present: label 'Save as' and three chips (AddressEditScreen.tsx:258-281). Agreed for P3 although not in the design.
- [major] Line under the default box — design: None — app: 'Your first address is your default.' or 'This is your default…' when the box is locked (AddressEditScreen.tsx:292-296). An extra element, kept by decision.
- [minor] Field — design: 46 high, radius 10, 1px #C7C7CC, text 15/400, padding left 14. Label 14/600 #111111, 5 above the field. — app: Min 48 high, radius 12, #AEAEB2, text 14. Label 13/600, gap 6 (TextField.tsx:92-104)
- [minor] Spacing — design: 16 from a field to the next label. 13 between paired fields. — app: 14 and 12 (AddressEditScreen.tsx:346-348)
- [minor] Delivery line — design: Tick 14 (stroke 2, #143A5E) + 4 gap + 'We deliver here' 14/400 #143A5E, 8 below the field — app: checkmark 14 and 13/400 brandDeep #103C64 (AddressEditScreen.tsx:325-331, 350-352)
- [minor] Default checkbox — design: 22x22, radius 4, #143A5E, white tick (stroke 3), at x16. Label 15/400, 12 gap. — app: Checkbox primitive with marginLeft -13; label body 14 (AddressEditScreen.tsx:283-290, 367)
- [minor] Footer — design: 'Save address' 358x54, radius 12, 16/600. No divider. — app: Button 52, 15/600, borderTop (AddressEditScreen.tsx:371-378)

### Specs

White board. Back 40x40 at x8 y18. 'New address' 26/700, letter-spacing -0.4, #111111 at x56 y22.
FIELDS at x16, 358 wide. Each label is 14/600 #111111, 5 above a field. Fields are 46 high, white, 1px #C7C7CC, radius 10, text 15/400 #111111 inset 14, placeholder #8A8A90. 16 from a field to the next label.
- Full name: label y72, field y94, 'Riya Shah'.
- Phone and Pincode: two 172-wide fields 13 apart. Labels y156, fields y178. Phone at x16 '98765 43210'; Pincode at x201 '380054'.
- Under Pincode (x202 y232): tick 14 (stroke 2, #143A5E), 4 gap, 'We deliver here' 14/400 #143A5E.
- 'Flat, house and street': label y262, field y284, '7 Shanti Kunj, Bodakdev'.
- 'Area (optional)': label y346, field y368, placeholder 'Area or locality'.
- 'Landmark (optional)': label y430, field y452, 'Opp. Judges Bungalow'.
- City and State: 172 wide, labels y512, fields y534. 'Ahmedabad' / 'Gujarat'.
CHECKBOX at x16 y606: 22x22, radius 4, #143A5E, white tick (stroke 3). 12 gap, then 'Use as my default address' 15/400 #111111.
CTA at x16 y766: 'Save address', 358x54, #143A5E, radius 12, 16/600 #FFFFFF. Goes back. No divider.

### Core API
- Save (new or edit) — yes — addressSave(input: AddressInput! { recipientName phone line1 city state pincode id line2 landmark isDefault label }): Address!
- Pincode check — yes — Query.serviceability(pincode: String!): Boolean!

### Risks
- Dropping the Save-as chips would send label null, which Core defaults to OTHER. Keeping them deviates from the design. The user decides.
- A 46-high field is under the 48dp touch target the app keeps (TextField INPUT_HEIGHT_DP).

## S-34 · Order placed — needs-changes

**Route:** /checkout/result

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/checkout/result.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/checkout/screens/CheckoutResultScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/dates.ts

### Changes

### Other differences
- [minor] Done mark — design: 88 circle in #F2F2F4. Check 40, stroke 2.2, #143A5E. — app: Circle in brandSoft #EEF2F6. Ionicons checkmark 40 in brandDeep #103C64 (CheckoutResultScreen.tsx:123-125, 233-240)
- [minor] Body text — design: 15/400, line-height 1.4, #4A4A50, 290 wide — app: 14 with line-height 19.6, maxWidth 300 (CheckoutResultScreen.tsx:250-257)
- [minor] Order number — design: Roboto Mono 13/400 #6B6B72 — app: Platform monospace 12 in textSecondary (CheckoutResultScreen.tsx:262)
- [minor] Status pill — design: 79x22, radius 11, #F2F2F4, clock 13, 'Placed' 13/600 #111111 — app: Clock 14, text 12/600 (CheckoutResultScreen.tsx:263-273)
- [minor] Timeline — design: Pending dots white with 1.5px #C7C7CC. Step labels 15/600 (done #111111, later #4A4A50). Card border #EFEFF2. — app: Dots 2px #AEAEB2. Labels 14/600. Border #ECECEF (CheckoutResultScreen.tsx:258, 276-280)
- [minor] Buttons — design: View my orders 54 high. Keep swiping 52, outline #C7C7CC. Both 16/600, radius 12, 12 apart, 30 from the bottom. — app: Button primitive 52/52, 15/600

### Specs

White board, no header.
HERO:
- Done mark: 88x88 circle, #F2F2F4, centred at x151 y56. Check 40 (stroke 2.2, #143A5E).
- 'Your order is placed!' 26/700, line-height 1.2, letter-spacing -0.4, #111111, centred at y164.
- Body at y204, centred, 290 wide, 15/400, line-height 1.4, #4A4A50: 'Kalki Studio will confirm it soon. Pay ₹3,549 in cash when it arrives.'
ORDER CARD at x16 y266, 358x224, 1px #EFEFF2, radius 12, inner padding 16 (20 at the top).
- 'SHZ-2026-000123' Roboto Mono 13/400 #6B6B72 at y290.
- Pill right-aligned at x278 y286: 79x22, radius 11, #F2F2F4. Clock 13, 5 gap, 'Placed' 13/600 #111111.
- Timeline: rail 2px #EFEFF2 at x40 from y334 to y466. Dots 12 at x34: done #143A5E; pending white with 1.5px #C7C7CC.
- Steps at x56:
  - y320 'Placed' 15/600 #111111, then 'Today, 6:42 pm' 13/400 #6B6B72
  - y368 'Confirmed by the shop' 15/600 #4A4A50, then 'Usually within a day' 13/400 #6B6B72
  - y416 'Shipped' 15/600 #4A4A50
  - y458 'Delivered · pay ₹3,549' 15/600 #4A4A50
BUTTONS:
- 'View my orders' at x16 y696: 358x54, #143A5E, radius 12, 16/600 #FFFFFF. Opens S-35.
- 'Keep swiping' at x16 y762: 358x52, white, 1px #C7C7CC, radius 12, 16/600 #111111. Opens S-10.

### Core API
- Placed order(s) — yes — CheckoutAttempt.orders: [Order!]! { id number status vendor { name } totalPaise placedAt paymentMethod }
- Status label — yes — Order.status: OrderStatus! (PLACED, CONFIRMED, …)

### Risks
- Roboto Mono is not bundled. Add @expo-google-fonts/roboto-mono or keep the platform monospace (the P4 report mentioned JetBrains Mono).

## Verifier corrections (92 claims confirmed)

- **S-28** [wrong] Findings 1 and 7: "The app uses colors.soldOut #E8605A at 1.5px; that colour does not appear anywhere in the design."
  - Corrected: #E8605A is in the design. It is the dark-mode sold-out colour: on page "02 · Dark mode", S-28's "Red border" stroke (2px) and the "SOLD OUT" pill fill are #E8605A. Only the light board uses #C2413B. Keep colors.soldOut as the dark value of the sold-out border and badge token, and make #C2413B (already colors.soldOutText) the light value. Do not delete it as an unused colour.
  - Evidence: Penpot search for fills and strokes of #E8605A: 0 hits on "00 · Cover & Kit", 0 on "01 · App", 2 on "02 · Dark mode" (Red border and SOLD OUT, both in Harper Supersoft Cardigan > S-28 · My Bag). Light S-28: Red border stroke #c2413b w2 inner, SOLD OUT fill #c2413b. colors.ts:51 soldOut '#E8605A', :53 soldOutText '#C2413B'.
- **S-28** [wrong] Build step 4: "Above the cover, keep at full strength: the SOLD OUT pill, the line 'Size: S · not available', the remove X, and tappable in-stock chips."
  - Corrected: In the design the in-stock chips (M, L, XL), Size guide and Move to closet all sit under the 70% grey cover and are drawn dimmed. Only the Red border, the SOLD OUT pill, 'Size: S · not available' and Remove sit above it. A transparent 38x32 hotspot 'Pick M → S-29' over M is what makes M tappable. The specs section of the mapping gets this right ('Hotspots on the in-stock chips'), but the build step does not. The user has to decide: draw the in-stock chips at full strength (an improvement, since greyed controls read as disabled) or follow the design and keep them greyed but tappable. The same goes for whether Size guide and Move to closet stay active on a sold-out line.
  - Evidence: Penpot S-28 > 'Harper Supersoft Cardigan' children, bottom to top: Card, photo, texts, S, M, L, XL, Size guide, Move to closet → S-17, Grey cover (#f5f5f7@0.7), Red border, SOLD OUT, 'Size: S · not available', 'Pick M → S-29' (fill #ffffff@0, 38x32 at the M chip's position), Remove. The exported PNG shows M/L/XL, Size guide and Move to closet greyed.
- **S-28** [wrong] Finding 2 / risk: "cartAdd merges into a line that already exists and caps the quantity at 20 (services.py:67-84)."
  - Corrected: cartAdd does not cap. When the variant is already a line and line.quantity + quantity > 20, it raises ApplicationError code quantity_limit and changes nothing. Otherwise it adds to that line. An app-side add-then-remove fails outright in that case. Also missing: cart_get orders lines by created_at, so a size changed through cartAdd and cartRemove becomes a new line and jumps to the bottom of My Bag, with a new line id. That breaks an open /bag/[lineId] card. A Core cartSetVariant keeps the line's place and id, which is one more reason to ask for it.
  - Evidence: shazlo-server/shazlo/orders/services.py:72-79 (if line.quantity + quantity > MAX_QUANTITY: raise ... 'quantity_limit'), models.py:29 MAX_QUANTITY = 20, services.py:21 MAX_LINES = 50, services.py:82-84 cart_full and create; selectors.py cart_get .order_by("created_at", "id").
- **S-28** [wrong] Risk: "Pieces with more than 4 sizes: four 38px chips fill the column (182 of about 226 dp), so chips must wrap."
  - Corrected: The arithmetic is off. The text column runs from card x120 to the inner right edge at x356, which is 236 wide. Four chips take 4×38 + 3×6 = 170 and five take 214, so five sizes fit on one row. Wrapping, and a card taller than 178, starts at six sizes, or earlier when chips must widen for labels such as XXL or 3XL.
  - Evidence: Penpot S-28: card 366 wide with padding 10; chip S at card x120 (board x172 minus card x52); chips 38x32, 6 apart (S x172, M x216, L x260, XL x304).
- **S-28, S-30** [missed] coreApi "Size guide (S-13): available yes, Product.sizeChart" and the Size guide link on every bag line and on the bag card, planned as phase A work
  - Corrected: Core has the data, but app-expo has neither an operation nor a screen for it. No file in app-expo/src queries sizeChart, and there is no S-13 Size guide screen or route. The Size guide links on S-28, S-29 and S-30 (hotspot 'Size guide → S-13') therefore depend on a phase B screen. Either S-13 is built first, or the links are left out until it exists.
  - Evidence: grep for sizeChart/SizeChart in app-expo/src (excluding generated gql): no hits. HelpScreen.tsx:38 says the size guide screen does not exist yet; ProductCardFront.tsx:35 and BagItem.tsx:34 say 'its screen comes later'. Penpot S-30 hotspot 'Size guide → S-13'; S-28 Notes FLOW.
- **S-28** [missed] Finding 4 / risk: dropping the stepper "takes away the only way to change quantity"
  - Corrected: Even with no stepper, lines with quantity above 1 keep appearing. Every swipe-up or Add to bag of a size already in the bag calls cartAdd(variantId, 1), and Core adds it to the existing line. The design's bag line shows no quantity at all, only the unit price ('₹1,799'), so a line of 2 would show the wrong figure and could not be reduced. Before the stepper goes, the user has to decide either to show 'Qty 2' and the line total, or to stop Discover, Liked and product pages from adding a size that is already in the bag. BagCardScreen already does the second ('Size S is in your bag').
  - Evidence: app-expo/src/features/cart/api/addToBag.ts:6-22 (cartAdd with quantity 1, used by useAddToBag from Discover, Liked and product pages); services.py:70-80 merges into the existing line; Penpot S-28 line shows only '₹1,799' 17/600.
- **S-28** [missed] Finding 5 / coreApi: "BagCart must also ask for product { variants { ... } }"; risk "Every line now loads all of its product's variants"
  - Corrected: The BagCart fragment is not only the bag's query. It is spread into CART_ADD (addToBag.ts:9), CART_SET_QUANTITY and CART_REMOVE. Adding product.variants to it makes every add to bag from Discover, Liked and product pages return all variants of every bag line. Decide whether that payload growth is acceptable, or use a separate fragment for the Bag query only. The in-stock subtotal also needs care if it is summed in the app: Variant.inStock is nullable, and null means stock is not tracked, which is not sold out (productDisplay.ts:62-63). Only inStock === false may be left out.
  - Evidence: app-expo/src/features/cart/api/addToBag.ts:6-12 (mutation CartAdd { cartAdd { ...BagCart } }); bag.ts:54-68; schema.graphql:581 inStock: Boolean (nullable); BagItem.tsx:40 uses inStock === false.
- **S-28 / shared** [missed] Finding 7: "Primary CTA: 358x54, radius 12, label 16/600 ... (Button primitive: 52 high, label 15/600)"; colour tokens: "Chip border #D1D1D6 (exists only as sheetHandle; add a chip-border token)"
  - Corrected: The Button primitive already has size="large": 54 high with a 16/600 (buttonMedium) label. It differs from the design CTA only in its 14 corners, so it can be adjusted rather than adding a new variant. The app also already has a sold-out-size token pair, colors.sizeSoldOutBorder #E5E5EA and colors.textDisabled #AEAEB2, used by LikedItem's chips. The design's sold-out chip uses dashed #D1D1D6 with an #8A8A90 label (#8A8A90 is colors.placeholder). The plan should say whether to change those tokens, which also changes Liked, or to add new ones.
  - Evidence: ui/primitives/Button.tsx:24-25, 71-72, 88-93, 101; ui/tokens/typography.ts:53 buttonMedium 16/600; radii.ts lg 14; colors.ts:44-46; features/liked/components/LikedItem.tsx:143-145; Penpot S-28 chip S: stroke #d1d1d6 w1 dashed.
- **S-28, S-29, S-30** [missed] Tab bar spec "at y772, 72 high, white, 1px #EFEFF2 top line", listed with no difference from the app
  - Corrected: The app's shared tab bar is 74 high plus insets and padded 14 at the bottom, against the design's 72. The top line colour matches (tabBorder #EFEFF2). This lives in the shared (tabs)/_layout.tsx and changes every tab screen, so it should be fixed once, together with the S-10 group, not per screen.
  - Evidence: app-expo/src/app/(tabs)/_layout.tsx:19-20 TAB_BAR_HEIGHT = 74, TAB_BAR_BOTTOM_PADDING = 14, :49-54; Penpot S-28 'Tab bar' board 390x72 at y772, 'Tab bar line' #efeff2 h1.
- **S-29** [unsupported] changes: change 8, alreadyInApp "no"
  - Corrected: The brief assigns change 8 to S-28 only, and the S-29 Notes board has no 'YOUR CHANGES' section. It reads only 'IN THE APP TODAY · P10 ... After picking a size that is in stock, checkout opens.' S-29 is the follow-on state of the same flow, so it should carry no change number. Its work (size change, 'Checkout · ₹7,348' label) belongs under S-28's change 8 and otherDifferences. Otherwise phase-A tracking counts change 8 twice.
  - Evidence: Penpot '01 · App' > 'S-29 · Notes' text: no 'YOUR CHANGES' entry; 'S-28 · Notes' lists '1 Change 8. The chosen size sold out...'.
- **S-28** [wrong] Change 8 evidence: ":187 dims only the photo, to 0.55"
  - Corrected: The app also greys and strikes the line's price on a sold-out line: colors.textDisabled #AEAEB2 with a line-through. The photo is not the only dimmed element. The design keeps the price unstruck under the cover, so both the grey and the strike go.
  - Evidence: app-expo/src/features/cart/components/BagItem.tsx:84-87 and :205 lineTotalSoldOut { color: colors.textDisabled, textDecorationLine: 'line-through' }.
