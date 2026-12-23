# Redesign: what the app needs from Core

Written 2026-12-21 for the Core session. The app is being rebuilt to the Penpot file "Shazlo app — new design" (43 screens, light and dark). These are the Core changes its screens need. Each one names the screen, the shape the app will code against, and what the app does until it lands. Nothing here changes an existing field: everything is additive.

Priority: **P1** blocks a designed flow; **P2** fills in a detail the design shows; **P3** is for later.

## P1

### 1. Change a bag line's size: `cartSetVariant` (S-28, S-29)

The bag now has size chips on each piece, and the person can switch to another size there (the user decided on 2026-12-21: one line per size; since 2026-12-22 a stepper sets how many of it).

```graphql
cartSetVariant(lineId: UUID!, variantId: UUID!): Cart!
```

- Atomic: the line keeps its id and its place in the bag (cart_get orders by created_at, so two calls move it to the bottom).
- If another line already holds `variantId`, merge into it or refuse with `already_in_bag`. Say which.
- Same errors as `cartAdd` for a sold-out or unbuyable variant.
- Registered for the app as an unsafe mutation (never resent after a lost answer).

**Until then:** the app calls `cartAdd` then `cartRemove`, so a lost connection never loses the piece; at worst the bag holds both sizes and the person is told. The two calls aren't atomic, the line moves to the bottom, and a bag at 50 lines cannot change a size (`cart_full`).

### 2. Subtotal of what can be bought (S-28)

`Cart.subtotalPaise` sums every line, sold-out ones included (`shazlo/orders/selectors.py:54`). The design's subtotal and its "Checkout · ₹7,348" count only lines that can be bought.

```graphql
type Cart { buyableSubtotalPaise: Int! }
```

**Until then:** the app adds up the in-stock lines itself.

### 3. Returns: what can be returned, until when, and why (S-36, S-37)

`Order` exposes neither per-item returnability nor the return itself, although Core holds both (`orders/models.py:303-305`, `Return.decline_reason`).

```graphql
type OrderItem {
  productId: UUID!
  returnable: Boolean!          # the value at purchase time
  returnableUntil: DateTime     # null when not returnable or not yet delivered
  returnStatus: ReturnStatus    # null when never asked
}
enum ReturnStatus { REQUESTED APPROVED DECLINED RECEIVED REFUNDED }
enum ReturnReason { DOES_NOT_FIT NOT_AS_PICTURED DAMAGED CHANGED_MIND }   # OTHER optional
returnRequest(orderId: UUID!, itemIds: [UUID!]!, reason: ReturnReason!, note: String = ""): Order!
```

- The reason values above are the design's four (S-37 draws exactly these; OTHER is optional). Agree them with the vendor portal: today `reason` is a free `String!`.
- Today the app sends the English label, so the switch maps: 'It does not fit' → `DOES_NOT_FIT`, 'Not as pictured' → `NOT_AS_PICTURED`, 'Damaged or faulty' → `DAMAGED`, 'Changed my mind' → `CHANGED_MIND`. Existing rows can be migrated by the same table.
- A declined return's reason should reach the app: `OrderItem.returnDeclineReason: String`.

**Until then (built in Phase B):** S-36 shows Return items on every delivered order, and S-37 lists every piece, with an intro that has no date. The app sends the reason's label as the string, sends `returnRequest` once and never again (on a lost answer it reads the order), and Core's `window_closed` / `not_returnable` refusals are shown per piece. Once `returnable` and `returnableUntil` are in the `Order` query, S-36's per-piece line and the intro date show with no other change.

### 4. The delivery address on an order (S-36)

Core already stores the snapshot when the order is placed (`customer_name`, `customer_phone`, `address_snapshot`). Expose it:

```graphql
type Order { deliveryAddress: CheckoutAddress }   # blank after account erasure
```

**Until then:** S-36 leaves out the address block.

### 5. Feedback (S-41 "Give your feedback")

```graphql
enum FeedbackTopic { SWIPING RECOMMENDATIONS CLOSETS CHECKOUT OTHER }
input FeedbackInput { rating: Int, topic: FeedbackTopic, message: String! = "", appVersion: String, platform: DevicePlatform }
feedbackSubmit(input: FeedbackInput!): Boolean!
```

- Open to guests and customers, and rate-limited per uid.
- `rating` is 1–5. Cap `message` at 2,000 characters.
- At least one of `rating` (1 to 5) or a non-blank `message` is required (decision D11). `topic` is optional, as no chip is picked at first; the other way to match is for the app to send OTHER when none is picked.
- Topic values must match the design's chips. The app will send whatever Core settles on.

**Until then:** Send feedback opens the mail app, prefilled to the support address.

### 18. Deleting an account must not strand an open order (S-43)

`deleted_customers_erase` (`shazlo/orders/erasure.py`) blanks the name, phone, address and note on every order of a deleted account, whatever its status, within about 5 minutes. An order that is placed, confirmed or shipped can then no longer be delivered, and a requested return cannot be collected. A returned order is still open too: cash and UPI refunds are paid by hand after the return, so the name and phone must last until the order is `refunded`. Either would do:

- `accountDelete` refuses with `open_orders` while the person has an order in `placed`, `confirmed`, `shipped`, `return_requested` or `returned`; or
- the sweep leaves those orders until they are finished, and erases them then.

The second also covers an order placed while the account is being deleted, and never keeps anyone from deleting.

Core also needs to expose `order_close_returned` (`shazlo/orders/refunds.py`). It closes a returned order with no money to send back, such as a cash order returned before its cash was recorded. Nothing calls it yet, so such an order can stay `returned` and keep its owner from deleting in the app.

**Until then:** the app asks for the orders before deleting and stops when one is open, saying why. Older app versions, and an order placed at the same moment on another phone, are not covered.

## P2

### 6. Who moved an order (S-35 "Cancelled by you")

`OrderStatusEvent` holds `actor_type` and `reason`, but `StatusStep` leaves them out.

```graphql
type StatusStep { actor: StatusActor  reason: String }
enum StatusActor { CUSTOMER VENDOR SHAZLO SYSTEM }
```

**Until then:** the app shows "Cancelled".

### 7. Last names for two-letter initials (S-22, S-24, S-26, S-27, S-40)

The design shows "RS", "PM" and "Riya Shah".

```graphql
input CompleteSignUpInput { lastName: String! = "" }
type Me { lastName: String! }
type ClosetMember { lastName: String! }
type ClosetPerson { lastName: String! }
type ClosetInvitePreview { inviterLastName: String!  memberFirstNames: [String!]! }
```

**Until then:** one initial.

### 8. A size filter and brand options (S-16 Filters, the Size and Brand pills)

```graphql
input FeedInput { sizes: [String!] = null }
type FilterOptions { sizes: [String!]!  brands: [String!]! }
```

`FilterOptions` has `stores` (vendors with a brand profile) but no list of big labels; `FeedInput.brands` exists without options to pick from.

**Until then (built in Phase B):** the Brand options come from `stores(gender, search: "")`, big labels and local stores together. The Size pill and the Size section are hidden behind `SIZE_FILTER_AVAILABLE` (false): `FeedFilters.sizes` and the 'size' section already exist in the app, so a size filter is a switch and a mapping once Core has one.

### 9. The size a reviewer bought (S-12 reviews)

```graphql
type PublishedReview { sizeLabel: String }   # "bought size M"
```

**Until then:** no size on reviews.

### 14. Account deletion leaves every closet (S-43)

Today `accountDelete` anonymises the user row and keeps its closet memberships. A deleted owner's shared closet then keeps its live invite links, and nobody can delete it or revoke them. Deletion should leave every closet as `closetLeave` does: promote the earliest editor to owner; else, if only viewers remain, revoke the live links; else, with nobody left, delete the closet.

**Until then:** the dialog says "You will leave any shared closets" (decision D13), which Core does not yet do. Legal should check this copy before release.

## P3

### 10. Mystery coins (S-10, S-15, behind a flag in the app)

```graphql
type Me { coinBalance: Int! }               # backed by UserProfile.rewards_balance
type PublicConfig { coinsEnabled: Boolean! }
```

**Until then:** the coins pill and sheet are behind a build-time flag that's off in production, and the pill shows 0.

### 11. Closet covers without loading every piece (S-22)

```graphql
type Closet { previews: [String!]! }   # up to four photo URLs
```

### 12. Image sizes for true-aspect masonry (S-20, S-22, S-24)

`ProductImage { width: Int, height: Int }`. This isn't needed now: the app uses the design's fixed tile heights.

### 13. Refuse a duplicate closet name

Two phones at once, or joining someone's closet, can still produce two closets with the same name (also asked in P4b).

**Until then (built in Phase B):** Rename and New closet check the name on the phone against the person's own closets, ignoring capitals and spaces.

### 15. Restart one store's feed (S-39)

`feedRestart` restarts the whole feed. In a store deck, Start swiping again therefore brings back pieces seen anywhere (decision D8).

```graphql
feedRestart(input: { vendorId: UUID, brand: String }): Boolean!   # null both: the whole feed
```

**Until then:** Start swiping again in a store deck restarts the whole feed.

### 16. An id on StoreCard

`StoreCard` has no `id`, so Apollo cannot normalise it and every Stores search is cached as its own list. `id: ID!` (the vendor id for a local store, a stable key for a label) would let the cache share cards.

**Until then:** each search's result is cached as it comes.

### 17. How many pieces the filters match (S-16 Filters, options book A-SW-12 · 3)

The chosen Filters sheet's main button says "Show 84 pieces": the number of pieces the draft filters would show, so a person sees a dead end before they apply it. Core has no count for a FeedInput.

```graphql
feedCount(input: FeedInput!): Int!   # pieces the deck would show for these filters, capped is fine ("999+")
```

A `count` on `feedFilterOptions` for the same input would also do. It shares the feed's rate limit, so the app would ask at most once per pause in picking.

**Until then:** the button says "Show results".
