# orders-stores

## Group findings

GROUP S-35 to S-39 (orders, returns, stores). Read from Penpot page "01 · App" (light) plus a colour sweep of page "02 · Dark mode". The Penpot plugin tab was suspended for about 10 minutes before it answered, so the first calls failed. All values below were read from the shapes once it was back.

SHARED FACTS FOR AN IMPLEMENTER
1. Header pattern on pushed pages (S-35, S-36, S-37). Back button is 40x40 at x8 y18, holding a 24 chevron-left stroked #111111 at 2. Title starts at x56 y22, Inter 700, letter-spacing -0.4, line-height 1.2. Title size: 28 on S-35, 26 on S-36 and S-37. Board y values are measured from the top of the safe area (no status bar is drawn).
2. Card and line colours: card border #EFEFF2 1px inner, radius 12. Secondary text #6B6B72. Body grey #4A4A50. Outlined button border #C7C7CC. Navy #143A5E. Amber #FAB62A. The app's colors.border is #ECECEF and colors.tabBorder is #EFEFF2, so the design's card line matches tabBorder, not border.
3. Order number font: Roboto Mono 13/400 #6B6B72. The app uses the system 'monospace' at 12, because JetBrains Mono is not bundled. Bundle Roboto Mono, or keep monospace and accept the gap.
4. Status pill (shared component StatusPill.tsx). Height 22, radius 11, 9 padding each side, 13 icon (stroke 2), gap 5, label 13/600. Colours (background / text and icon):
   - Placed: #F2F2F4 / #111111, clock icon.
   - Shipped: #E8F1FA / #2F6EA5, box icon.
   - Delivered: #E7EFF6 / #143A5E, check icon.
   - Cancelled: #F2F2F4 / #111111, x icon.
   - Return requested / Returned / Refunded are not drawn. Keep the app's returnSoft/returnText look for them.
5. Tab bar. The design draws it on S-35, S-38 and S-39, but NOT on S-36 or S-37. app-expo's /orders and /orders/[id] are root Stack screens outside (tabs) (src/app/_layout.tsx:48-49), so Your orders has no tab bar today.
   - Showing it means moving orders/index into (tabs) as a hidden tab, the way profile.tsx is done, or nesting a stack inside a tab.
   - Active-tab look: the active Stores tab is the search icon stroked #143A5E at 2.2 (inactive tabs: #111111 at 1.6/1.8). The app draws the filled Ionicon in #111. This belongs to the tab-bar owner.
   - On S-39 the Discover tile is shown active (image tile) and Stores inactive, so the store deck lives under Discover in the design.
6. Core gaps found:
   a. OrderItem has no returnable, returnWindowDays or productId (schema.graphql:317-325). Core's own OrderItem model does hold returnable and return_window_days (returns.py:103-108), so the "Returnable until 21 Nov" / "No returns on this item" lines and the S-37 "cannot be returned" note can't be computed today. Proposed: add `returnable: Boolean!` and `returnableUntil: DateTime` (or `returnWindowDays: Int!`) to OrderItem in order_graphql.py:59-80.
   b. Order has no delivery address (schema.graphql:299-315), so the S-36 address block can't be shown. Proposed: add `deliveryAddress: CheckoutAddress`, a snapshot taken at placement.
   c. StatusStep has no actor, so "Cancelled by you" can't be told apart from a shop cancel.
   d. returnRequest takes free text `reason: String!` (1-300 chars, returns.py:56-61), not an enum. The app must send a fixed string per radio choice: either English labels or stable codes such as does_not_fit, not_as_pictured, damaged, changed_mind. Agree with the vendor portal which.
   e. Return rules: one open return per order. The whole order goes to RETURN_REQUESTED. A declined return goes back to DELIVERED. An approved one goes to RETURNED, and no second return is possible after that.
   f. Error codes from returnRequest: validation_error (fields itemIds or reason), not_found, invalid_transition (order not DELIVERED), return_not_allowed with extra.items {orderItemId: "not_returnable" | "window_closed"}. Rate limit: order_write_user, 30 a minute.
7. Stores in Core is ready. `stores(gender, search)` returns [StoreCard] sorted by name, search under 80 chars. Each card is kind LOCAL (vendorId set) or LABEL (brand set), with name, city, logoUrl, genders and previewImages (at most 2). To open a store's deck, call feed(input: {gender, vendorIds: [vendorId]}) for LOCAL or feed(input: {gender, brands: [brand]}) for LABEL. Core ORs the two lists together (catalog/selectors.py:189-196).
8. The app's deck is gender-only: fetchSlate(client, gender) at feed/api/feed.ts:48-50, and the controller is keyed by gender (useDeck.ts:21, deckController setGender). Generalise the key to {gender, vendorIds?, brands?} so a store deck reuses DeckScreen, SwipeDeck and the swipe queue.
9. Change 3 (card) shared work. The FEED query (feed.ts:8-38) does not ask for `rating { average count }`, and CardProduct (ui/patterns/productDisplay.ts:17-28) has no rating. Core already serves Product.rating: Rating {average: Float!, count: Int!}, null until there are enough approved reviews. MRP and % off are already built (ProductCardFront.tsx:160-171). The new-design card has NO brand line above the title on S-10 or S-39; the app shows brandLine() (ProductCardFront.tsx:152-155).
10. No feature-flag mechanism exists in app-expo; grep found none. The coins pill needs one.
11. Dark mode (page 02) tokens these screens use:
    - Background #0E0B09; card fill #1A1512; card border #2E2622.
    - Primary text #FFFCE3; secondary #B5AA9C; body #D9CFC2; placeholder #9A8E80.
    - Pill fill #241D19, text #FFFCE3; Shipped text and icon #9CC3E6.
    - Timeline dots and line become amber #FAB62A.
    - Primary CTA: #FAB62A fill with #17120E label. Checkbox on: #FAB62A with #17120E tick. Outlined button and radio-off border #4A3F37.
    - Tab bar #17120E with #2E2622 line; active Stores icon stroke #FAB62A.
    - Coins pill #241D19 with #3A302A stroke. Filter chips #1A1512 with #2E2622 stroke; divider #3A302A. The swipe card itself is unchanged.
12. Dark board IDs: S-35 b52a743b-8e21-8095-8009-1946735635ec, S-36 …1946a5e4c1bd, S-37 …1946d70566d0, S-38 …194700ada609, S-39 …19473183185f.

## S-35 · Your orders — needs-changes

**Route:** /orders (src/app/orders/index.tsx, root Stack, outside (tabs))

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/orders/index.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/screens/OrderListScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/components/StatusPill.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/domain/orderCard.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/api/orders.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/i18n/en.json, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/_layout.tsx

### Changes
- **Change 4** (in app: no). Evidence: OrderListScreen.tsx:149-178 and StatusPill.tsx:14-20 use light-only tokens from ui/tokens/colors.ts.
  - Build: Dark board b52a743b-8e21-8095-8009-1946735635ec:
- Background #0E0B09.
- Order cards #1A1512 with a #2E2622 border.
- Title, summary and pill labels #FFFCE3; number, shop and date line #B5AA9C.
- Every pill fill #241D19; the Shipped label and icon #9CC3E6, the rest #FFFCE3.
- Tab bar #17120E with a #2E2622 line.

### Other differences
- [major] Tab bar — design: The tab bar shows under the list (y772, 72 high, Discover / Closets / Stores / Liked / Bag, bag badge). — app: orders/index is a root Stack screen (_layout.tsx:48), so there is no tab bar.
- [minor] Title — design: "Your orders" 28/700, line-height 1.2, letter-spacing -0.4, #111111, at x56 y22 — app: 30/700, lineHeight 36, letter-spacing -0.6 (OrderListScreen.tsx:153-160)
- [minor] Back button — design: 40x40 at x8 y18, 24 chevron-left stroked #111111 at 2 — app: 48x48 with header paddingTop 12 and paddingLeft 4 (lines 151-152); the title still lands at x56
- [minor] Card — design: 358 wide at x16, first card at y72, 14 between cards, radius 12, white, #EFEFF2 1px inner border. Content: 16 padding each side, 20 above the pill row, 18 below the photo. Cards are 126 high. — app: padding 16, gap 10 between cards, border colors.border #ECECEF (lines 162-164)
- [minor] Order number — design: Roboto Mono 13/400 #6B6B72 — app: monospace 12, textSecondary #4A4A50 (line 167)
- [minor] Status pill — design: Height 22, radius 11, 9 padding each side, 13 icon, gap 5, label 13/600.
- Placed #F2F2F4/#111111
- Shipped #E8F1FA/#2F6EA5
- Delivered #E7EFF6/#143A5E
- Cancelled #F2F2F4/#111111 — app: Padding 3/10/3/8, 14 icon, gap 4, label 12/600 (StatusPill.tsx:35-44).
- Shipped brandSoft #EEF2F6 / #2B5E80
- Delivered #EEF2F6 / brandDeep #103C64
- Cancelled text #4A4A50 (StatusPill.tsx:14-20)
- [minor] Photo — design: 48x56, radius 8, 52 below the card top; text column at x92 (12 gap) — app: 48x64, radius 12 (line 169)
- [minor] Shop name — design: 12/600 #6B6B72, no letter-spacing — app: 11/700 textTertiary, letter-spacing 0.2 (line 172)
- [minor] Summary line — design: "2 items · ₹3,549" 17/600 #111111, 2 below the shop name — app: 15/600 (line 173)
- [minor] Date/payment line — design: 14/400 #6B6B72, 1 below the summary — app: 13/400 #6B6B72 (line 174)
- [minor] Chevron — design: 20 chevron-right stroked #111111 at 1.6, right edge 16 from the card edge — app: 20, colors.textTertiary #6B6B72 (line 140)
- [minor] Cancelled line copy — design: "9 Oct · Cancelled by you" — app: "{{day}} · Cancelled" (en.json:584). Core cannot say who cancelled.

### Specs

Board 390x844, white. Values are from Penpot board b52a743b-8e21-8095-8009-193d736d10b0.

HEADER
- Back: 40x40 at x8 y18, chevron-left 24 stroked #111111 at 2. Goes to S-40 Profile (router.back).
- Title "Your orders": Inter 28/700, line-height 1.2, letter-spacing -0.4, #111111, at x56 y22.

LIST
- Starts at y72. Cards are 358 wide at x16, 126 high, 14 apart, white, radius 12, #EFEFF2 1px inner border.
- Card row 1: order number at x+16, y+24, Roboto Mono 13/400 #6B6B72 ("SHZ-2026-000123"). Status pill right-aligned 16 from the right edge, y+20.
- Status pill: height 22, radius 11, 9 padding each side, 13 stroked icon (stroke 2), gap 5, label Inter 13/600.
  - Placed: #F2F2F4 fill, #111111, clock icon.
  - Shipped: #E8F1FA fill, #2F6EA5, box icon.
  - Delivered: #E7EFF6 fill, #143A5E, check icon.
  - Cancelled: #F2F2F4 fill, #111111, x icon.
- Card row 2, at y+52: photo 48x56, radius 8, at x+16. Text column at x+76 (12 gap after the photo):
  - Shop: 12/600 #6B6B72 ("Kalki Studio").
  - 2 below: summary 17/600 #111111 ("2 items · ₹3,549", "1 item · ₹3,550").
  - 1 below: date line 14/400 #6B6B72 ("Today · Cash on delivery", "12 Nov · UPI on delivery", "11 Nov · Cash on delivery", "9 Oct · Cancelled by you").
  - Chevron-right 20 stroked #111111 at 1.6, vertically centred on the photo, right inset 16.
- Whole card is tappable and goes to S-36.

TAB BAR
- y772, 72 high, white, 1px #EFEFF2 top line.
- Five 52x48 targets at x21, 95, 169, 243, 317. Discover: 30 tile, radius 5. Other icons 26, stroked #111111 at 1.6.
- Bag badge: 18 circle #FAB62A with a 1.5 white inner ring, count 10/600 #143A5E.

### Core API
- List the person's orders, newest first, paged — yes — Query.orders(cursor: String = null, limit: Int = null): [Order!]! ; type Order { id number status paymentMethod paymentStatus vendor{id name} items[OrderItem] subtotalPaise deliveryFeePaise totalPaise placedAt paymentDueAt eta history[StatusStep] cursor }. Used by features/orders/api/orders.ts:12-37
- Who cancelled ("Cancelled by you") — no — type StatusStep { status: OrderStatus! at: DateTime! } has no actor; Order has no cancelledBy field

### Risks
- Moving Your orders under the tab bar changes navigation: it is a root Stack screen today, and RequireAccount wraps it.
- "Cancelled by you" cannot be told apart from a shop cancel without Core work. Keep "· Cancelled" until Core adds it.
- Changing StatusPill's colours also changes Order details, which shares the component. Return requested / Returned / Refunded have no design.

## S-36 · Order details — needs-changes

**Route:** /orders/[id] (src/app/orders/[id].tsx)

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/orders/[id].tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/screens/OrderDetailScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/api/order.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/domain/orderCard.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/components/StatusPill.tsx

### Changes
- **Change 4** (in app: no). Evidence: OrderDetailScreen.tsx:218-274 uses light tokens only.
  - Build: Dark board b52a743b-8e21-8095-8009-1946a5e4c1bd:
- Background #0E0B09.
- Timeline and Items cards #1A1512 with a #2E2622 border.
- Timeline dots and line #FAB62A (not navy).
- Titles and values #FFFCE3; dates, quantities and the shop line #B5AA9C; pay line and address #D9CFC2.
- Pill #241D19.
- Return items button fill #1A1512, border #4A3F37, label #FFFCE3.

### Other differences
- [major] Return items button and the S-37 flow — design: Outlined button 358x52 at x16 y714: white, radius 12, #C7C7CC 1px inner border. Rotate-left icon 18 (stroke 1.8, #111111), gap 8, label "Return items" 16/600 #111111, centred. Opens S-37. — app: Missing. The file says returns come in P6 (OrderDetailScreen.tsx:31-32).
- [major] Per-piece return line — design: Third line under each piece, 13/400: "Returnable until 21 Nov" in #143A5E, or "No returns on this item" in #6B6B72. — app: Missing (lines 180-187). Core's OrderItem has no return fields.
- [major] Delivery address block — design: Below the items card:
- Map-pin icon 18 (#111111, stroke 1.6) at x16 y617.
- Name "Riya Shah" 15/600 #111111 at x46 y616.
- Address "12 Satellite Road, Ahmedabad 380015" 15/400 #4A4A50 at x46 y638. — app: Missing. Core's Order carries no address (lines 31-32).
- [major] Footer — design: No divider. Return items button at y714. "Get help with this order" 15/600 #111111, centred, at y790. — app: Footer with a 1px top border, padding 12/16/24. Help 14/600 at 44 high, plus Cancel order (secondary) when placed or confirmed (lines 103-118, 254-263). Keep Cancel order: it is not in the design, but it is the app's P4 gate.
- [minor] Title — design: "Order details" 26/700, letter-spacing -0.4 — app: Text variant title, 24/600, letter-spacing -0.3 (line 98)
- [minor] Number row — design: Number Roboto Mono 13/400 #6B6B72 at x16 y82; pill right-aligned at y76 — app: monospace 12 #4A4A50 (line 227)
- [minor] Timeline — design: Card y108, 162 high. Dots 12 at card x+18; rows 37 apart. Labels 15/600 #111111 at x56. Dates 14/400 #6B6B72, right-aligned to inset 16. Navy line 2 wide runs from the centre of the first dot to the last. — app: Labels 14/600; dates 13/400 #6B6B72. Dot outlines are #AEAEB2 when a step is not done yet (lines 231-239).
- [minor] Items card — design: Header "Kalki Studio · 3 items" 12/600 #6B6B72. Photos 48x64, radius 8, rows 72 apart. Title 15/600; quantity 13/400 #6B6B72; price 15/600 right-aligned. Total row has NO divider: "Paid by cash on delivery" 15/400 #4A4A50 and the total 20/700 #111111. — app: Header 11/700 with letter-spacing 0.2. Photo radius 12. Title 14/600, price 14/600. 1px divider above the total. Pay text 14/400; total 18/600 (lines 240-251).

### Specs

Board 390x844, white, no tab bar. Values are from Penpot board b52a743b-8e21-8095-8009-193dbc3df8b8.

HEADER
- Back: 40x40 at x8 y18, chevron 24 stroked #111111 at 2.
- Title "Order details": 26/700, line-height 1.2, letter-spacing -0.4, at x56 y22.

NUMBER ROW
- "SHZ-2026-000041": Roboto Mono 13/400 #6B6B72 at x16 y82.
- Pill "Delivered" (#E7EFF6 / #143A5E, check icon) right-aligned at y76, 22 high.

TIMELINE CARD
- x16 y108, 358x162, white, radius 12, #EFEFF2 1px inner border.
- Four rows 37 apart. Dot centres at y138, 175, 212, 249 (12 dots #143A5E at card x+18).
- Vertical line 2 wide #143A5E from y138 to y249.
- Label 15/600 #111111 at x56 (Placed, Confirmed, Shipped, Delivered).
- Date 14/400 #6B6B72, right-aligned at x358 ("11 Nov", "11 Nov", "12 Nov", "14 Nov").

ITEMS CARD
- x16 y284, 358x314, same card style.
- Header "Kalki Studio · 3 items" 12/600 #6B6B72 at y304 (20 padding top, 16 left).
- Rows start at y326, 72 apart. Photo 48x64, radius 8, at x32. Text at x92, starting 4 below the photo top:
  - Title 15/600 #111111.
  - Size × quantity 13/400 #6B6B72, 3 below ("M × 1", "L × 1", "Free size × 1").
  - Return line 13/400, 2 below: "Returnable until 21 Nov" in #143A5E, or "No returns on this item" in #6B6B72.
  - Price 15/600 #111111, right-aligned at x358, centred on the row ("₹999", "₹2,550", "₹748").
- 18 below the last photo, the pay row:
  - "Paid by cash on delivery" 15/400 #4A4A50 at x32.
  - Total "₹4,297" 20/700 #111111, right-aligned, baseline-aligned with the pay text.
  - 22 bottom padding.

ADDRESS (no card)
- Pin icon 18 at x16 y617.
- Name "Riya Shah" 15/600 #111111 at x46 y616.
- Address line 15/400 #4A4A50 at x46 y638.

FOOTER
- "Return items" outlined button at x16 y714, 358x52, white, radius 12, #C7C7CC 1px. Rotate-ccw icon 18 stroked #111111 at 1.8, gap 8, label 16/600 #111111, centred.
- "Get help with this order" 15/600 #111111, centred, at y790 (18 high). Opens Help.

### Core API
- One order with its timeline, pieces, totals — yes — Query.order(id: UUID!): Order ; type StatusStep { status: OrderStatus! at: DateTime! } ; type OrderItem { id: UUID! title: String! size: String color: String imageUrl: String unitPricePaise: Int! quantity: Int! } (features/orders/api/order.ts:9-36)
- Per-piece returnability and the date it ends ("Returnable until 21 Nov") — no — Not on OrderItem (schema.graphql:317-325). Core has OrderItem.returnable and return_window_days internally (orders/returns.py:103-108); the window runs from delivered_at. Product.returnable / returnWindowDays exist, but OrderItem has no productId, and Core deliberately uses the item's value at purchase time. Proposed: OrderItem.returnable: Boolean!, OrderItem.returnableUntil: DateTime.
- Delivery address — no — type Order has no address field. CheckoutAddress exists only on CheckoutAttempt.deliveryAddress. Proposed: Order.deliveryAddress: CheckoutAddress.
- Whether to show Return items — partly — Order.status DELIVERED plus history DELIVERED.at. The window itself needs the per-item fields above. One open return per order: RETURN_REQUESTED blocks a second request.
- Cancel order (app's existing extra) — yes — orderCancel(id: UUID!, reason: String = null): Order!

### Risks
- Without the Core OrderItem return fields, the app can only guess eligibility. Showing Return items on every delivered order would let Core refuse with return_not_allowed / window_closed after the person has filled S-37.
- Without Order.deliveryAddress the address block must stay out. Matching it from the addresses list is wrong if the address was edited or deleted.
- The design shows only the delivered state. There is no layout for Return requested / Returned (status pill only), nor for placed orders, where the app's Cancel order must stay.

## S-37 · Return items — not-built

**Route:** none (proposed /orders/[id]/return, root Stack, no tab bar)

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/screens/OrderDetailScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/orders/api/order.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/primitives/Checkbox.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/primitives/Button.tsx

### Changes
- **Change 4** (in app: no). Evidence: The screen does not exist.
  - Build: Dark board b52a743b-8e21-8095-8009-1946d70566d0:
- Background #0E0B09.
- Text: titles #FFFCE3; intro #D9CFC2; quantities and notes #B5AA9C.
- Checkbox on: #FAB62A with a #17120E tick. Checkbox off: #1A1512 fill, #4A3F37 border.
- Radio on: ring and dot #FFFCE3. Radio off: #4A3F37.
- Divider #2E2622.
- CTA #FAB62A with a #17120E label.

### Other differences
- [major] Whole screen — design: Tick pieces, pick one of four reasons, Request return · N items, then back to S-36 — app: Nothing. OrderDetailScreen.tsx:31-32 says returns come in P6. The ui Checkbox (Checkbox.tsx:14-51) can be reused: 22 box, radius 4, navy when checked. Off-state differences: border #AEAEB2 1 vs design #C7C7CC 1.5; tick 16 Ionicon vs design 14 at stroke 3.

### Specs

Board 390x844, white, no tab bar. Values are from Penpot board b52a743b-8e21-8095-8009-193dfaf3417f.

HEADER
- Back: 40x40 at x8 y18, chevron 24 stroked at 2.
- Title "Return items": 26/700, letter-spacing -0.4, at x56 y22.

INTRO (x16 y72, width 358)
- "Choose what to send back. Returns are open until " 15/400 #4A4A50, line-height 1.4, then "21 Nov." in 700.
- The date is the latest return-until date among the pieces that can be returned.

PIECE ROWS (start y132, 74 apart: 60 photo + 14)
- Checkbox 22x22 radius 4 at x16, vertically centred.
  - On: #143A5E fill, white check 14 stroked at 3.
  - Off: white fill, #C7C7CC 1.5 inner border.
- Photo 44x60, radius 8, at x50.
- Title 15/600 #111111 at x106, 12 below the photo top.
- Size × quantity 13/400 #6B6B72, 2 below the title.
- Price 15/600 #111111, right-aligned at x374, centred.
- Only returnable pieces are listed. The example ticks Denim Boyfriend Shorts ₹999 and leaves Ajrakh Block-Print Kurta ₹2,550 unticked.

DIVIDER
- 1px #EFEFF2 at y276, x16 to x374.

NOT-RETURNABLE NOTE
- Info-circle icon 14 stroked #6B6B72 at 1.6, at x16 y289.
- Text 13/400 #6B6B72 at x36: "Cotton Mul Dupatta cannot be returned." (one line per non-returnable piece; hide the line when there are none).

REASONS
- Heading "Why are you returning it?" 19/700 #111111 at x16 y318.
- Four radio rows, 20 radio at x16, rows at y360, 404, 448, 492 (44 apart). Label 15/400 #111111 at x46.
  - On: 17 ring stroked #111111 at 2, with a 9 #111111 dot.
  - Off: 17 ring stroked #C7C7CC at 1.5.
- Choices: "It does not fit" (selected in the example), "Not as pictured", "Damaged or faulty", "Changed my mind".

BOTTOM
- Primary button at x16 y742, 358x54, #143A5E, radius 12. Label "Request return · 1 item" 16/600 white; it pluralises by ticked count ("· 2 items").
- Footnote "The shop will confirm and arrange a pickup." 13/400 #6B6B72, centred, at y808.
- After success, go back to S-36. That screen then shows status Return requested.

### Core API
- Request the return — yes — Mutation.returnRequest(orderId: UUID!, itemIds: [UUID!]!, reason: String!): Order!
- Only for a DELIVERED order, and only for items that are returnable and inside their window, counted from delivered_at.
- reason: trimmed, 1 to 300 characters.
- Errors: validation_error (fields.itemIds / fields.reason), not_found, invalid_transition, return_not_allowed with extra.items {id: "not_returnable"|"window_closed"}.
- The order moves to RETURN_REQUESTED (orders/returns.py:47-100). Rate limit 30 a minute.
- Statuses after the request — yes — enum OrderStatus { PLACED CONFIRMED SHIPPED DELIVERED CANCELLED RETURN_REQUESTED RETURNED REFUNDED }. Vendor approves (RETURNED, stock restocked) or declines (back to DELIVERED, with a reason in history).
- Which pieces can be returned, and until when (list, note line, intro date) — no — OrderItem lacks returnable / returnWindowDays / returnableUntil. Needs a Core change (see S-36).
- A reason enum — no — reason is a free String! The app must send a fixed string per choice. Agree the values with the vendor portal.

### Risks
- Until Core exposes per-item returnability, the app cannot hide non-returnable pieces or show the "open until" date. It would have to show every piece and rely on return_not_allowed afterwards. Recommend shipping S-37 only after the OrderItem fields land.
- Never resend returnRequest automatically. A lost answer, then a resend, would fail with invalid_transition, because the order would already be RETURN_REQUESTED. Read the order again instead, as the cancel flow does (order.ts:38-41).
- One return per order: once approved (RETURNED), the remaining pieces can never be returned. The UI should not suggest a second return.

## S-38 · Stores — not-built

**Route:** /(tabs)/stores (src/app/(tabs)/stores.tsx), the Stores tab

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/(tabs)/stores.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/stores/screens/StoresScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/stores/index.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/app/(tabs)/_layout.tsx

### Changes
- **Change 4** (in app: no). Evidence: StoresScreen.tsx:4-9 is a PendingScreen placeholder.
  - Build: Dark board b52a743b-8e21-8095-8009-194700ada609:
- Background #0E0B09.
- Search box and store cards #1A1512 (no border).
- Title and store names #FFFCE3. Caption, genders and search icon #B5AA9C. Placeholder #9A8E80.
- Tab bar #17120E; active Stores icon stroke #FAB62A.

### Other differences
- [major] Whole screen — design: Grey page: title, search field, caption, one card per store with two photos, name, genders, chevron — app: PendingScreen saying "This screen is built in P5b (filters and stores)" (StoresScreen.tsx:4-9).

### Specs

Board 390x844. Values are from Penpot board b52a743b-8e21-8095-8009-193e335421a9.

PAGE
- Background #F5F5F7 (= colors.surfaceSoft). No back button.
- Title "Stores": 30/700, line-height 1.2, letter-spacing -0.4, #111111, at x20 y26.

SEARCH
- Field at x16 y70, 358x46, white, radius 14, no border, no shadow.
- Magnifier icon 22 stroked #6B6B72 at 1.8, at left 14, top 12.
- Placeholder "Search stores" 16/400 #8A8A90 at left 46.

CAPTION
- "Swipe one store at a time" 14/600 #6B6B72 at x20 y132.

STORE CARDS
- Start y154. Each card is x12, 366x104 (wider than the search field), white, radius 16, no border or shadow, 8 apart.
- Two photos 58x80 radius 8, at left 12 and 74 (4 apart), top 12. Use StoreCard.previewImages[0..1].
- Text block at left 146, width 170, vertically centred in the card:
  - Name 18/700, line-height 1.15, #111111, in capitals ("ZARA", "MARKS & SPENCER", "BULBUL FASHIONS", "BONKERS CORNER"), wrapping to 2 lines.
  - 4 below: genders 14/400 #6B6B72 ("Women · Men" or "Women"), from StoreCard.genders.
- Chevron-right 20 stroked #111111 at 1.6, at left 330, vertically centred.
- Tapping a card opens S-39 for that store.
- The list scrolls; the tab bar is pinned at y772 with Stores active (icon stroked #143A5E at 2.2).

### Core API
- List stores with search, per collection — yes — Query.stores(gender: ProductGender = null, search: String! = ""): [StoreCard!]!
- type StoreCard { kind: StoreKind! vendorId: UUID brand: String name: String! city: String logoUrl: String genders: [ProductGender!]! previewImages: [String!]! }
- enum StoreKind { LOCAL LABEL }
- Matches part of the name, ignoring case; sorted by name; search at most 80 characters. Lists only stores with something in the feed. previewImages holds at most 2 (catalog/selectors.py:290-380).

### Risks
- The design shows no WOMEN / MEN switch on Stores. Decide whether to pass the Discover collection as `gender`, or null (every store); genders then show on each card.
- Search should be debounced. Core rate-limits stores under the feed rule (FEED_PER_USER / FEED_PER_IP).
- Names are entered in capitals in the design; Core returns names as stored ("Zara"). Use textTransform uppercase.
- Store cards are 366 wide at x12 while the search field is 358 at x16. This is in the design; keep it or align both to 16 deliberately.

## S-39 · Store deck · Zara — not-built

**Route:** none (proposed: a store deck screen, e.g. /store/[key], drawn by DeckScreen with a store filter; the design shows the Discover tab active)

**Files:** C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/screens/DeckScreen.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/components/DiscoverHeader.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/api/feed.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/hooks/useDeck.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/features/feed/deck/deckController.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/ProductCardFront.tsx, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/ui/patterns/productDisplay.ts, C:/Users/Aryan's LOQ/Desktop/Projects/App/app-expo/src/lib/i18n/en.json

### Changes
- **Change 3** (in app: partly). Evidence: Original price and % off already exist: ProductCardFront.tsx:160-171 (MRP 13/400 white at 0.7 opacity, struck through; off 13/700 colors.accent #FAB62A; styles 278-280). The rating line is left out on purpose (ProductCardFront.tsx:35). The FEED query asks for no rating (feed/api/feed.ts:8-38), and CardProduct has no rating (productDisplay.ts:17-28).
  - Build: 1. Add `rating { average count }` to FEED in feed.ts, and `rating?: {average: number; count: number} | null` to CardProduct.
2. In the right-hand price column, above the MRP row, add a rating row, right-aligned, items centred, shown only when rating is not null:
   - average with one decimal, 13/600 white ("4.7");
   - gap 5, golden star 14 box (filled star path about 10x9.4, #FAB62A);
   - gap 5, "|" 13/400 white at 0.55 opacity;
   - gap 5, "{count} reviews" 13/500 white ("980 reviews"; S-10 shows "4k reviews", so counts of 1000 and over are compact).
3. Spacing: rating row at y681, MRP row at y702 (~5 gap), price at y722 (~4 gap).
4. MRP and off are unchanged: MRP 13/400 white at 0.7, line-through; gap 6; off 13/700 #FAB62A.
5. Price 30/600, line-height 1, letter-spacing -0.8 (the app matches).
6. The design card also has NO brand line above the title. The app's brandLine (ProductCardFront.tsx:152-155) should go, unless the S-10 owner decides otherwise.
- **Change 1** (in app: no). Evidence: DiscoverHeader.tsx:25 says "The design's coins counter is left out on purpose". No feature-flag mechanism exists in src.
  - Build: Coins pill in the top bar, behind the coins feature flag:
- x267 y19, 63x32, radius 16, #143A5E.
- Coins image 32x24 at left 3, top 4.
- Count "0" 15/700 #F6C752 (colors.goldSolid) at left 41.
- Opens S-15.
- Share the component with S-10 / S-11.
- **Change 4** (in app: no). Evidence: DeckScreen.tsx:219-223 has a hard-coded light gradient #5F5770→#FFFFFF.
  - Build: Dark board b52a743b-8e21-8095-8009-19473183185f:
- Background #0E0B09.
- Store name, WOMEN/MEN and chip labels #FFFCE3. Selected underline #FAB62A.
- Coins pill #241D19 with a #3A302A stroke.
- Filter chips and filter button #1A1512 with a #2E2622 stroke; divider #3A302A.
- The card is unchanged (#EDEDF0 placeholder, white text over the black shade).
- Tab bar #17120E.

### Other differences
- [major] Store deck itself — design: A store card opens the swipe deck filtered to that store — app: No store deck. fetchSlate sends only {gender} (feed.ts:48-50), and the deck controller is keyed by gender (useDeck.ts:21). Generalise to {gender, vendorIds?, brands?} and render DeckScreen with that filter.
- [major] Wordmark replaced by the store name — design: "ZARA" 28/800, letter-spacing 1, line-height 1.2, white, at x16 y18, where the Shazlo logo sits on S-10 — app: DiscoverHeader always draws the logo image (DiscoverHeader.tsx:18, 32-37). Add a `title` prop or a store variant.
- [major] Filters row — design: Row at y64, 32 high, scrolls sideways:
- Filter button 40x32, radius 16, white at 0.86, sliders icon 18 stroked #111111 at 1.8.
- 1x20 divider #111111 at 0.2, 8 gap each side.
- Chips "Brand", "Price", "Product", "Color", "Size": 32 high, radius 16, white at 0.86, 14 horizontal padding, label 14/500 #111111, gap 8.
- All open S-16. — app: Left out until filters are built (DeckScreen.tsx:246-247). Filters belong to another group.
- [major] Size guide link — design: "Size guide" 13/600 white, underlined, right-aligned at x356 on the size-chip row (y643). Opens S-13. — app: Left out (ProductCardFront.tsx:35).
- [major] No way back — design: No back or close control. The only exits are the tab bar and WOMEN→S-10 / MEN→S-11 links. — app: n/a. Decide whether the store deck gets a back or close affordance (Android back works regardless).
- [minor] Collection labels — design: "WOMEN" / "MEN" 13/600, letter-spacing 2, white. Selected has a 2px #FAB62A underline (60 wide, 2 below the text); unselected at 0.62 opacity. Targets 70x36 and 46x36 starting x128, 4 apart. — app: "WOMAN" / "MAN" (en.json:143-144); 12 gap; 44 high targets (DiscoverHeader.tsx:100-104).
- [minor] Profile icon — design: 40x40 target at x336 y14; 28 person icon (circle 9.3, rounded rect 18.7x9.1 radius 3.9) stroked #111111 at 1.5 — app: 44x44 Ionicons person-outline 28 (DiscoverHeader.tsx:118-125)
- [minor] Card frame — design: Card x16 y108, 358x662, radius 22, #EDEDF0. Shadow 0 10 28 #111111 at 0.12. It ends 2 above the tab bar (y770). — app: Shadow radius 14 / offset 10 / 0.12 (ProductCardFront.tsx:194-203). deckArea padding top 8 / bottom 16 (DeckScreen.tsx:250).
- [minor] Share and details buttons — design: Share 44 at card x+10 y+22, Ionicon-like arrow-redo 26 fill #111111. Details 44 at x+304 y+20, info circle 28 stroked at 1.6. — app: Both at top 20 (ProductCardFront.tsx:211-228). This matches within 2px.

### Specs

Board 390x844. Values are from Penpot board b52a743b-8e21-8095-8009-193e79896a69.

BACKGROUND
- Vertical gradient: #5F5770 at 0, #9C94AC at 110, #D8D3E0 at 240, #F4F2F7 at 360, #FFFFFF at 480 (same as DeckScreen today).

TOP BAR
- Store name "ZARA": 28/800, letter-spacing 1, white, at x16 y18. Use StoreCard.name in capitals.
- WOMEN target 70x36 at x128 y16: label 13/600, letter-spacing 2, white; 2px #FAB62A underline, 60 wide, at y44.
- MEN target 46x36 at x202: same label at 0.62 opacity, no underline.
- Coins pill (change 1, behind the flag): x267 y19, 63x32, radius 16, #143A5E. Coin image 32x24. Count 15/700 #F6C752.
- Profile: 40x40 at x336 y14, person icon 28 stroked #111111 at 1.5.

FILTER ROW (y64, 32 high)
- Filter button 40x32 white at 0.86, radius 16, sliders icon 18.
- Divider 1x20 #111111 at 0.2.
- Chips Brand / Price / Product / Color / Size: white at 0.86, radius 16, 14 horizontal padding, 14/500 #111111, gap 8. Scrolls off the right edge.

CARD
- x16 y108, 358x662, radius 22, #EDEDF0 under a cover photo. Shadow 0 10 28 #111111 at 0.12.
- Photo segments: top 10, sides 14, 3 high, gap 4, radius 2. Current #111111 at 0.75, others at 0.16.
- Share (44, icon 26 fill #111111) top-left at x+10 y+22. Details (i) (44, icon 28) top-right.
- Bottom shade from card y+435 to the bottom: black at 0, 0.5 at 45%, 0.84 at 100%.
- Size chips at card y+528: 30 high, radius 15, white at 0.75 1px inner border, 10 horizontal padding, label 12/500 white, gap 6. Sold-out chip at 0.45 opacity, label 12/600 line-through (example "L"). Sizes XS S M L XL.
- "Size guide" 13/600 white underlined, right edge at card inset 18, same row.
- Right column (right inset 18):
  - Rating row at y681: "4.7" 13/600 white · star 14 #FAB62A · "|" 13/400 white at 0.55 · "980 reviews" 13/500 white, gaps 5.
  - MRP row at y702: "₹6,990" 13/400 white at 0.7, struck through · gap 6 · "15% off" 13/700 #FAB62A.
  - Price "₹5,950" at y722: 30/600, line-height 1, letter-spacing -0.8, white.
- Left column: name "Black Lace Slip Dress" 17/500, line-height 1.25, white, at x34 y710, width about 167, at most 2 lines. No brand line.
- Bottom padding 18.

TAB BAR
- y772. The Discover tile is shown active.

FLOWS
- (i) → S-12 Product details.
- A size chip → S-14 Size picked.
- Size guide → S-13.
- WOMEN / MEN → S-10 / S-11.
- Coins → S-15.
- Profile → S-40.
- Filters → S-16.

### Core API
- Feed for one store — yes — Query.feed(input: FeedInput!): FeedBatch!
- input FeedInput { gender: ProductGender = null … vendorIds: [UUID!] = null … brands: [String!] = null }
- StoreCard says: pass `vendorId` (LOCAL) or `brand` (LABEL) to feed(input: {vendorIds / brands}) to swipe only that store (feed/graphql.py:246-248).
- The two lists are ORed (catalog/selectors.py:189-196).
- Rating and review count on the card — yes — type Product { … rating: Rating } ; type Rating { average: Float! count: Int! }. Null until enough approved reviews (catalog/graphql.py:220-224).
- Original price and % off — yes — type Variant { pricePaise: Int! mrpPaise: Int! inStock: Boolean } (already used by priceLine in productDisplay.ts)
- Mystery coins balance — no — Nothing in Core. Build behind a feature flag showing 0, as decided.
- Store name and identity to open the deck — yes — StoreCard.name, kind, vendorId, brand from Query.stores. Pass them to the route (vendorId for LOCAL, brand for LABEL).

### Risks
- Generalising the deck controller's key from gender to a filter object touches deckController.ts (drop-and-reload on change, stale-answer guard) and the swipe queue's slateId handling. Test that switching WOMEN/MEN inside a store keeps the store filter.
- A store with nothing in one collection gives an empty deck at once. StoreCard.genders says which collections have items; preselect one of those, and show SeenAll/empty copy for the store.
- "Seen everything" in a store deck: feedRestart restarts the whole feed, not just the store. Check what Start again should do there.
- Changing the shared card (rating row, removing the brand line) also changes Liked, Bag card and Closet piece screens. Coordinate with the S-10/S-11/S-14/S-19/S-25/S-30 owners.
- Review-count formatting ("980 reviews", "4k reviews") and the 1-decimal average need i18n plural and compact rules.

## Verifier corrections (104 claims confirmed)

- **S-35, S-36 (shared fact 6b)** [missed] Order has no delivery address. Proposed: add `deliveryAddress: CheckoutAddress`, a snapshot taken at placement.
  - Corrected: Core already takes and stores that snapshot. Order.customer_name, customer_phone and address_snapshot are written when the order is placed. The Core work is only to expose them as a GraphQL field in Order.from_model: no new snapshot and no migration. On account erasure Core blanks these fields to empty strings, so the app has to handle an empty address.
  - Evidence: shazlo-server/shazlo/orders/models.py:139-143 (customer_name, customer_phone, address_snapshot); orders/checkout.py:389 (address_snapshot=address at placement); orders/erasure.py:35,68 (blanked); order_graphql.py:110-141 (from_model drops it)
- **S-35 (shared fact 6c)** [missed] StatusStep has no actor, so "Cancelled by you" can't be told apart from a shop cancel. Core cannot say who cancelled.
  - Corrected: This is only an API gap. Core records who made every move, and why: OrderStatusEvent has actor_type, actor_id and reason. The GraphQL StatusStep simply leaves them out. The Core change is small: add actor (and reason) to StatusStep.
  - Evidence: orders/models.py:333-335 (actor_type, actor_id, reason on OrderStatusEvent); order_graphql.py:83-86 and 136-139 (StatusStep built from to_status and created_at only); schema.graphql:504-507
- **S-36, S-37** [unsupported] Vendor approves (RETURNED) or declines (back to DELIVERED, with a reason in history).
  - Corrected: The app cannot read a decline reason, and it cannot read the return at all. The reason is held in OrderStatusEvent.reason and Return.decline_reason, but neither is exposed. Order has no Return or ReturnItem field either. As a result: (1) after a decline the order is just DELIVERED again; the app's timeline() for DELIVERED builds the four on-its-way steps from the first matching history entries, so the request and the decline disappear, and cardLine shows the normal paid line; (2) while RETURN_REQUESTED, S-36 cannot show which pieces are being returned. These are Core gaps the mapping did not list.
  - Evidence: schema.graphql:299-315 (Order: no returns field), 504-507 (StatusStep {status, at}); orders/returns.py:85,151 (Return.reason, decline_reason); app-expo/src/features/orders/domain/orderCard.ts:81-84 (timeline), 58-59 (default paid line)
- **S-37 (and S-38)** [missed] returnRequest / stores are available; never resend returnRequest automatically.
  - Corrected: app-expo has no ReturnRequest mutation and no Stores query yet. Every new mutation document must be registered in MUTATION_POLICIES, or the operationPolicies test fails the build. ReturnRequest should be UNSAFE_MUTATION, as OrderCancel is; that is where "never resend" is enforced. A new Stores query falls under QUERY_DEFAULT: up to 4 attempts with unknown-outcome retry. Each attempt counts against feed_user (60/min), which stores shares with the feed.
  - Evidence: app-expo/src/infrastructure/graphql/operationPolicies.ts:9-10, 22, 73 (OrderCancel: UNSAFE_MUTATION), 100-103; __tests__/operationPolicies.test.ts:29; shazlo/feed/graphql.py:37 (FEED_PER_USER 60/min), 325-326
- **S-35..S-39 (change 4)** [missed] Dark mode: alreadyInApp "no", because the screens use light-only tokens (the only evidence given).
  - Corrected: Two app-wide prerequisites block change 4 and are not mentioned. (1) app.config.ts sets userInterfaceStyle: 'light', so the phone's dark setting is never reported. Following the phone needs 'automatic', and because runtimeVersion uses the fingerprint policy, that means a new native build, not an OTA update. (2) colors is a static const read by module-level StyleSheet.create in every screen. A theme context or hook has to exist before any screen can switch. Nothing in src uses useColorScheme or Appearance today.
  - Evidence: app-expo/app.config.ts:77 (userInterfaceStyle: 'light'), runtimeVersion { policy: 'fingerprint' } in the same object; src/ui/tokens/colors.ts:5-73; e.g. OrderListScreen.tsx:149, OrderDetailScreen.tsx:218; grep for useColorScheme/Appearance in src finds nothing
- **S-39** [missed] Changes listed: 3, 1 and 4. WOMEN/MEN labels, profile icon and the coins slot are treated as S-39-only otherDifferences.
  - Corrected: Change 2 (today's top bar) also applies to S-39. Its top bar is S-10's top bar with only the logo swapped for the store name; every other element is at the same position and size. The work therefore lives in the shared DiscoverHeader, owned by S-10/S-11, and S-39 depends on it rather than duplicating it.
  - Evidence: Penpot S-10 'Top bar': WOMEN x128 y16 70x36, MEN x202 y16 46x36, Mystery coins x267 y19 63x32, Profile x336 y14 40x40, Filters row y64. S-39 has the same values. app-expo/src/features/feed/components/DiscoverHeader.tsx:27-86
- **S-39** [missed] appRoute: none (proposed: a store deck screen, e.g. /store/[key]); the design shows the Discover tab active.
  - Corrected: A root-Stack route like /store/[key] (the way orders is set up) would draw no tab bar. The design draws the tab bar with Discover active, so the store deck has to live inside (tabs): either a hidden tab like profile, or a stack nested in the index tab. DeckScreen also needs new props. It keeps the collection in internal state, defaulting to 'woman', and renders DiscoverHeader with no title or filter input.
  - Evidence: Penpot S-39 'Tab bar' at y772 with the 'S tile' image-filled (active), Stores icon #111111/1.8; app-expo/src/app/(tabs)/_layout.tsx:80-83 (hidden profile tab); _layout.tsx:40-61 (root Stack); DeckScreen.tsx:55-56, 225-231
- **S-35** [missed] Risk: moving Your orders under the tab bar changes navigation; it is a root Stack screen and RequireAccount wraps it.
  - Corrected: Profile is not the only entry point. Checkout result does dismissTo('/cart') then push('/orders'), and Help pushes '/orders'; both change behaviour if orders becomes a hidden tab, and Back would no longer always return to Profile. The route test also asserts these paths.
  - Evidence: app-expo/src/app/checkout/result.tsx:10-13; src/app/help.tsx:10; src/app/(tabs)/profile.tsx:11; src/test/routes.test.tsx:55-56
- **S-39 (shared fact 8)** [missed] The controller is keyed by gender; generalise the key to {gender, vendorIds?, brands?}.
  - Corrected: createDeckController is already generic over the key type G, so its types need no change. However, setGender treats a key as changed by reference (next === gender), so an object key would drop and reload the deck on every render unless it is memoised or turned into a string. useDeck passes its key straight into setGender in an effect.
  - Evidence: app-expo/src/features/feed/deck/deckController.ts:46, 59, 74 (generic G), 241-243 (setGender compares with ===); hooks/useDeck.ts:20, 29
- **S-36, S-37** [missed] Return items button: missing. S-37 notes only Checkbox and Button can be reused.
  - Corrected: The existing Button already matches the S-36 Return items button when used with variant secondary and an icon: white, 1px #C7C7CC, 52 high, radius 12, 18 icon, 8 gap. The only difference is the label, 15/600 instead of 16/600. For the S-37 primary (54 high, radius 12): Button's 'large' size is 54 high but uses radius 14. Checkbox has a 48dp touch target, which overlaps the photo at x50 if the box sits at x16.
  - Evidence: app-expo/src/ui/primitives/Button.tsx:47-53, 72-73, 91-92, 99, 132; typography.ts:49 (button 15/600); radii.ts (lg 14); Checkbox.tsx:40; Penpot S-36 'Return items → S-37' 358x52 r12 #c7c7cc/1, label 16/600; S-37 CTA 358x54 r12
- **S-36 (change 4)** [missed] Dark build for S-36 lists titles/values #FFFCE3, dates/quantities/shop line #B5AA9C, pay line/address #D9CFC2.
  - Corrected: The build leaves out the per-piece return line. In dark, "Returnable until 21 Nov" is #FFFCE3, not navy (light uses #143A5E). "No returns on this item" is #B5AA9C, and "Get help with this order" is #FFFCE3.
  - Evidence: Penpot dark S-36 b52a743b-8e21-8095-8009-1946a5e4c1bd: 'Returnable until 21 Nov' fills #fffce3; 'No returns on this item' #b5aa9c; 'Get help with this order' #fffce3
- **S-37** [unsupported] Intro: the date is the latest return-until date among the pieces that can be returned.
  - Corrected: The design gives only one date ("21 Nov") and no rule for choosing it; "latest" is the mapping's own assumption. Core keeps a separate window per item. If the windows differ, the latest date would promise too much for pieces with shorter windows, and Core would then refuse them with window_closed. Use the earliest date, or show dates per piece, or agree the rule with the user.
  - Evidence: orders/models.py:304-305 (return_window_days per OrderItem); orders/returns.py:103-108 (window checked per item); Penpot S-37 intro text 'Choose what to send back. Returns are open until 21 Nov.'
- **S-35..S-37 (shared fact 6a)** [wrong] OrderItem has no returnable, returnWindowDays or productId. Core's own OrderItem model holds returnable and return_window_days (returns.py:103-108).
  - Corrected: The citation points at the wrong file. The fields are defined on the model at orders/models.py:303-305; returns.py:103-108 only reads them. The model also holds product_id, so exposing productId on OrderItem is equally trivial.
  - Evidence: shazlo-server/shazlo/orders/models.py:295 (product_id), 303-305 (returnable, return_window_days)
- **S-39** [wrong] Profile icon in the app: 44x44 Ionicons person-outline 28 (DiscoverHeader.tsx:118-125).
  - Corrected: The facts are right but the line citation is not: the file has only 116 lines. The profile button is at DiscoverHeader.tsx:61-69, and its 44x44 style is at line 105.
  - Evidence: app-expo/src/features/feed/components/DiscoverHeader.tsx:61-69, 105 (file ends at 116)
- **Shared fact 7 (S-38)** [wrong] stores(gender, search): search under 80 chars.
  - Corrected: Core refuses only when len(search) > 80, so up to 80 characters is accepted ("at most 80", as the S-38 entry itself says).
  - Evidence: shazlo/feed/graphql.py:44 (MAX_STORE_SEARCH = 80), 320-323
- **S-39** [unsupported] Card frame difference: design shadow 0 10 28 #111111 at 0.12 vs app shadow radius 14 / offset 10 / 0.12.
  - Corrected: This is not a real difference. A React Native shadowRadius of 14 renders like a CSS blur of about 28 (blur ≈ 2 × shadowRadius), so offset, colour and opacity all match the design. Android draws from elevation 6 anyway.
  - Evidence: app-expo/src/ui/patterns/ProductCardFront.tsx:199-203; Penpot S-39 swipe card shadow offsetY 10, blur 28, #111111 @0.12
- **S-39 (change 1)** [missed] Coins pill: coins image 32x24 at left 3, top 4.
  - Corrected: app-expo has no coins image yet: assets/design holds only the logos, the Discover tab tiles and the welcome images. The 32x24 'Coins' image fill has to be exported from Penpot and added as an asset, shared with S-10, S-11 and S-15.
  - Evidence: app-expo/assets/design: logo-about.png, logo-tagline.png, logo.png, tab-discover-active.png, tab-discover.png, welcome/; Penpot S-39 'Mystery coins → S-15' > 'Coins' 32x24 image fill
- **S-35, S-38, S-39 (tab bar)** [missed] Tab bar: y772, 72 high (the app's size is not compared).
  - Corrected: The app's tab bar is 74 high plus the safe-area inset, padded 0 10 14 (from the old canvas). The design's is 72. This difference belongs to the tab-bar owner, alongside the active-icon colour.
  - Evidence: app-expo/src/app/(tabs)/_layout.tsx:18-20, 48-55; Penpot S-35/S-39 'Tab bar' 390x72 at y772
