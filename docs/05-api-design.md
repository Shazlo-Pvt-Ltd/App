# 05. API design

| | |
| --- | --- |
| Status | Draft v1.0 for team review. Aligned to `architecture.md`: the **core** API carries the whole customer buying path including checkout and the Razorpay webhook; the **vendor-admin** API is the seller back-office and acts on orders and stock only by asking core |
| Date | 2026-10-20 |
| Depends on | `02-user-flows.md`, `architecture.md`, `04-database-design.md` |
| Feeds | `06-mvp-slice-and-migration.md` |

**Legend:** `[As-is]` exists today on the Django backend (REST under `/v1`), `[Target]` the design, `[MVP]` built by Oct 30, `[Assumption]` needs a team decision.

**Service tags:** every endpoint is tagged **core** (Django, `api.shazlo.store`) or **vendor-admin** (FastAPI, `vendor-api.shazlo.store`). Internal routes are tagged **internal**.

## 1. Surfaces

| Surface | Service | Style | Base | Clients | Status |
| --- | --- | --- | --- | --- | --- |
| App API | core | GraphQL | `api.shazlo.store/graphql` | Customer app (and the website's swipe demo) | `[Target]`; REST under `/v1` for the `[MVP]` (section 10) |
| Customer commerce routes (cart, checkout, orders, returns) | core | REST (MVP) / GraphQL (target) | `api.shazlo.store/v1/*` | Customer app | `[MVP]` |
| Public API (previews, config, serviceability, contact) | core | REST, no login | `api.shazlo.store/v1/public/*` | Website, app, deep-link previews | `[MVP]` |
| Payment webhook | core | REST, signed | `api.shazlo.store/v1/webhooks/razorpay` | Razorpay | `[MVP]` built, active only when the payments switch is on |
| Vendor application | vendor-admin | REST, no login | `vendor-api.shazlo.store/api/v1/public/vendor-applications` | Website form | `[MVP]` |
| Vendor portal API | vendor-admin | REST (FastAPI) | `vendor-api.shazlo.store/api/v1/vendor/*` | Vendor portal single-page app | `[MVP]` |
| Admin API | vendor-admin | REST (FastAPI) | `vendor-api.shazlo.store/api/v1/admin/*` | Admin pages; SQLAdmin at `admin.shazlo.store` covers data screens | `[MVP]` |
| Other webhooks (WhatsApp provider, courier) | vendor-admin | REST, signed | `vendor-api.shazlo.store/api/v1/webhooks/*` | Providers | `[Target]` (they only trigger commands to core) |
| Internal commands | core | REST, HMAC-signed | `/internal/v1/*` on core | Vendor-admin only | `[MVP]`; section 8 |
| Internal events | both | REST, HMAC-signed | `/internal/v1/events` on each | The other service only | `[MVP]`; section 8 |
| Health | both | REST | `/healthz`, `/readyz` | Monitoring | `[MVP]` |

**Why two APIs.** The customer app and the vendor portal have different users, data, tokens and release rhythms. **Core owns money, stock and orders**, so everything that touches them is a core route; the vendor-admin API never changes them directly, it asks core through section 8. The app talks only to core; the portal and admin talk only to the vendor-admin service.

**Why GraphQL for the app and REST for the rest.** App screens need different slices of the same data (a product card, a product page, a cart line), which GraphQL serves in one request. The vendor portal, website forms, webhooks and the internal API are simple resource calls or fixed-format callbacks, where REST is the better fit (and FastAPI generates the OpenAPI file). **For the MVP the app keeps using REST** on core (section 10); the decision record is `adr/0002`, and it concerns **core only**.

## 2. Conventions

| Topic | Rule |
| --- | --- |
| Format | REST: JSON, `snake_case`. GraphQL: `camelCase` |
| Ids | UUID strings |
| Money | Integer paise, field names end in `_paise` (REST) or `Paise` (GraphQL). Currency is always INR |
| Time | ISO 8601 in UTC |
| Pagination | Cursor based: `?cursor=<opaque>&limit=20` (maximum 50). Response has `items` and `next_cursor` (null at the end) |
| Auth: customer app (core) | `Authorization: Bearer <Firebase ID token>`. The person signs in with Firebase on the phone (anonymous guest, Google, or email and password; phone OTP only if switched on); core verifies the token itself (audience is the Firebase project id, no call to Firebase per request) and finds its own user by the Firebase uid. The role (`guest`, `customer`) comes from core's database, never from token claims. The token lasts one hour and the Firebase SDK on the phone refreshes it; core issues no customer tokens (ADR 0009) |
| Auth: vendor and admin (vendor-admin) | `Authorization: Bearer <access token>`, issued by the vendor-admin service, audience `vendor`, its own signing key. Access token 15 minutes, refresh token 7 days with rotation. A token from one service is **never** accepted by the other |
| Auth: internal | HMAC signature headers, section 8.1. No user tokens |
| Headers | `X-Request-Id` (returned on every response and **passed on to the other service** so one request can be traced across both), `X-App-Version` (sent by the app), `Idempotency-Key` (required on order placement, optional on other writes) |
| Errors (REST, both services) | `{"message": "...", "extra": {"code": "...", "fields": {...}}}` with the HTTP status below |
| Errors (GraphQL) | A GraphQL error with `extensions: {code, extra}` |
| Unknown or someone else's object | `404`, never `403` |
| Rate limits | 429 with `Retry-After`; limits in section 9 |
| Versioning | Additive changes in place; breaking changes get a new path version; GraphQL fields are deprecated first and removed only after old app versions are gone |
| Contracts | Core: committed `schema.graphql` (and the REST `openapi.json` for the MVP routes). Vendor-admin: `openapi.json` for the vendor, admin and public routes. **Internal API and event schemas** live in `contracts/` in the portal repo, with a pinned copy in the core repo (`architecture.md` section 10.2). CI fails when any of them is stale or has a breaking change |

**Error codes** (`extra.code`; owner is the service that raises it):

| Code | HTTP | Owner | When |
| --- | --- | --- | --- |
| `unauthenticated` | 401 | both | Missing, expired or wrong-audience token, or a bad internal signature. Core adds `extra.reason`: `missing`, `expired`, `invalid`, `provider_not_allowed`, `no_account` (call `startSession`), `account_deleted`, `revoked` |
| `sign_in_stale` | 401 | core | A sensitive call (`completeSignUp`, `accountDelete`) with a sign-in older than 5 minutes; sign in again (for email and password, re-authenticate with the password) and retry |
| `signup_required` | 403 | core | A guest used a customer-only operation |
| `already_signed_up` | 409 | core | `completeSignUp` by someone who is already a customer |
| `verification_required` | 422 | core | `completeSignUp` without a verified phone or email (an anonymous sign-in proves nothing) |
| `email_not_verified` | 422 | core | `completeSignUp` with an email and password account whose email is not verified yet: send the verification email, and refresh the token once the link has been clicked |
| `consent_required` | 422 | core | Terms or privacy version missing or too long |
| `not_found` | 404 | both | Unknown id, or not yours |
| `validation_error` | 422 | both | Bad input; `extra.fields` lists problems |
| `invalid_transition` | 409 | core (orders), vendor-admin (products, vendors) | Status change not allowed from the current status |
| `not_cancellable` | 409 | core | The order can no longer be cancelled by the customer |
| `stock_unavailable` | 409 | core | Not enough available stock; `extra.lines` lists the variants |
| `stock_below_reserved` | 409 | core | A vendor tried to set `on_hand` below what is reserved |
| `version_conflict` | 409 | both | `expected_version` is stale (inventory set, copies) |
| `not_serviceable` | 422 | core | Pincode outside the launch area |
| `cart_empty` | 422 | core | `orderPlace` with nothing in the cart |
| `cart_changed` | 409 | core | A cart line's product was withdrawn or its variant removed; `extra.variantIds` lists them (they are never dropped silently) |
| `catalog_updating` | 409 | core | One vendor's lines carry different commission rates because a rate change is still arriving; ask again in a moment |
| `return_not_allowed` | 422 | core | `returnRequest` for items that cannot be returned; `extra.items` maps each item id to `not_returnable` or `window_closed` |
| `payment_unavailable` | 503 | core | Online payment could not be started (Razorpay unreachable, or the switch is on but not configured); the orders are cancelled at once |
| `vendor_not_approved` | 403 | core, vendor-admin | Vendor is not `approved` (a customer cannot buy from a suspended vendor) |
| `product_not_editable` | 409 | vendor-admin | Product is in review |
| `online_payments_disabled` | 409 | core | A checkout asked for `online` while the switch is off |
| `payment_pending` | 409 | core | A vendor tried to confirm an online order that is not yet paid |
| `file_too_large` | 413 | vendor-admin | Upload over the limit |
| `unsupported_media_type` | 415 | vendor-admin | Wrong file type |
| `rate_limited` | 429 | both | Too many requests |
| `idempotency_conflict` | 409 | both | Same key used with a different request body |
| `service_unavailable` | 503 | vendor-admin, core | Vendor-admin could not reach core within 3 seconds for a command, or core cannot check sign-in keys or the revocation marker for a sensitive call; safe to retry, and the app must not sign the person out |

The scaffold currently turns every expected error into HTTP 400; the API layer should map `extra.code` to the statuses above `[Target change]`.

## 3. App API (GraphQL, core) `[Target]`

Rules: production accepts **persisted queries** only; query depth limit 10 and alias limit 15 (already in `shazlo/api/schema.py`); the IDE and introspection are off outside development; every mutation that changes money or stock accepts an idempotency key.

Cart, stock, prices, orders and payments are **core's own data**: products and variants come from the catalog copy (`catalog_items`), availability from `inventory`, and `orderPlace` is a single core transaction. Core does not call the vendor-admin service to take an order.

### 3.1 Schema sketch

```graphql
scalar UUID
scalar DateTime

enum Gender { WOMEN MEN OTHER UNSPECIFIED }
enum SwipeAction { LIKE DISLIKE SAVE CART ORDER }
enum OrderStatus { PLACED CONFIRMED SHIPPED DELIVERED CANCELLED RETURN_REQUESTED RETURNED REFUNDED }
enum PaymentMethod { COD UPI_ON_DELIVERY ONLINE }
enum PaymentStatus { PENDING PAID FAILED REFUNDED }

enum Role { GUEST CUSTOMER }
enum DevicePlatform { ANDROID IOS WEB }
type Me { id: UUID!  role: Role!  email: String  phone: String  firstName: String! }   # gender and rewards arrive with their phases

type PublicConfig { minAppVersion: String!  onlinePaymentsEnabled: Boolean!
                    paymentMethods: [PaymentMethod!]!  launchCities: [String!]! }

type Vendor { id: UUID!  name: String! }  # slug and logoUrl come when the catalog copy stores them
type ProductImage { url: String!  angle: String!  position: Int! }
type Variant { id: UUID!  size: String  color: String  pricePaise: Int!  mrpPaise: Int! }  # inStock arrives with inventory (Phase 5)
type Product { id: UUID!  title: String!  description: String  vendor: Vendor  fabric: String
               gender: String!  images: [ProductImage!]!  variants: [Variant!]!
               minPricePaise: Int!  brandName: String  returnable: Boolean!  returnWindowDays: Int
               buyable: Boolean!  externalUrl: String }

type FeedBatch { slateId: UUID!  products: [Product!]!  category: String  explanation: String }

type Closet { id: UUID!  name: String!  members: [ClosetMember!]!  items: [Product!]!  itemCount: Int! }
type ClosetMember { id: UUID!  firstName: String!  role: ClosetRole! }   # OWNER | EDITOR; no phone, email or address of other members

type CartLine { id: UUID!  variant: Variant!  product: Product!  quantity: Int! }
type Cart { lines: [CartLine!]!  subtotalPaise: Int! }

type Address { id: UUID!  recipientName: String!  phone: String!  line1: String!  line2: String
               landmark: String  city: String!  state: String!  pincode: String!  isDefault: Boolean! }

type OrderItem { id: UUID!  title: String!  size: String  color: String  imageUrl: String
                 unitPricePaise: Int!  quantity: Int! }   # id is what returnRequest takes
type StatusStep { status: OrderStatus!  at: DateTime! }
type Order { id: UUID!  number: String!  status: OrderStatus!  paymentMethod: PaymentMethod!
             paymentStatus: PaymentStatus!  vendor: Vendor!  items: [OrderItem!]!
             subtotalPaise: Int!  deliveryFeePaise: Int!  totalPaise: Int!
             placedAt: DateTime!  paymentDueAt: DateTime  eta: DateTime  history: [StatusStep!]!
             cursor: String! }   # pass to orders(cursor:) for the orders after this one; eta is not estimated yet
type PaymentIntent { provider: String!  razorpayOrderId: String!  amountPaise: Int!  keyId: String! }
type OrderPlacePayload { orders: [Order!]!  payment: PaymentIntent }   # payment only for ONLINE

enum ProductGender { WOMEN MEN UNISEX }   # what a product is for; the profile `Gender` enum above is the person's
input FeedInput { gender: ProductGender  minPricePaise: Int  maxPricePaise: Int  fabric: [String!]
                  categories: [String!]  vendorIds: [UUID!]  source: String }   # closetId arrives with closets (Phase 4)
input SwipeInput { productId: UUID!  action: SwipeAction!  dwellMs: Int  slateId: UUID
                   position: Int  clientEventId: UUID! }
input CompleteSignUpInput { termsVersion: String!  privacyVersion: String!  firstName: String = "" }
# phone and email are never sent: core takes them from the verified Firebase token
input AddressInput { id: UUID  recipientName: String!  phone: String!  line1: String!
                     line2: String  landmark: String  city: String!  state: String!
                     pincode: String!  isDefault: Boolean }
input OrderPlaceInput { addressId: UUID!  paymentMethod: PaymentMethod!  note: String }

type Query {
  me: Me!
  publicConfig: PublicConfig!
  feed(input: FeedInput!): FeedBatch!
  product(id: UUID!): Product
  vendors(cursor: String, limit: Int): [Vendor!]!
  closets: [Closet!]!
  closet(id: UUID!): Closet
  cart: Cart!
  addresses: [Address!]!
  serviceability(pincode: String!): Boolean!
  orders(cursor: String, limit: Int): [Order!]!
  order(id: UUID!): Order
  serverVersion: String!
}

type Mutation {
  startSession: Me!                                  # creates the guest the first time; safe to repeat
  completeSignUp(input: CompleteSignUpInput!): Me!   # the guest becomes a customer (needs Google, or an email and password with a VERIFIED email, or phone if enabled; sign-in within the last 5 minutes)
  accountDelete: Boolean!

  swipeRecord(input: SwipeInput!): Boolean!
  swipeRecordBatch(inputs: [SwipeInput!]!): Boolean!

  closetCreate(name: String!): Closet!
  closetAddItem(closetIds: [UUID!]!, productId: UUID!): [Closet!]!
  closetRemoveItem(closetId: UUID!, productId: UUID!): Closet!
  closetInvite(closetId: UUID!): String!             # returns a share token, shown once (only its hash is stored)
  closetInviteRevoke(closetId: UUID!): Boolean!      # owner only; kills every active invite of the closet
  closetJoin(token: String!): Closet!
  closetLeave(closetId: UUID!): Boolean!
  closetAddToCart(closetId: UUID!, productIds: [UUID!]!): Cart!

  cartAdd(variantId: UUID!, quantity: Int!): Cart!
  cartSetQuantity(lineId: UUID!, quantity: Int!): Cart!
  cartRemove(lineId: UUID!): Cart!

  addressSave(input: AddressInput!): Address!
  addressDelete(id: UUID!): Boolean!

  orderPlace(input: OrderPlaceInput!, idempotencyKey: String!): OrderPlacePayload!   # one core transaction
  orderCancel(id: UUID!, reason: String): Order!
  returnRequest(orderId: UUID!, itemIds: [UUID!]!, reason: String!): Order!

  deviceRegister(pushToken: String!, platform: DevicePlatform!, appVersion: String): Boolean!
  deviceUnregister(pushToken: String!): Boolean!   # on logout, so the next person on the phone gets nothing
}
```

`orderPlace` returns a list because a cart with products from two vendors becomes two orders (one per vendor, linked by `checkout_group_id`); the optional `payment` is present only for `ONLINE`.

### 3.2 Operations behind each screen

| Screen or action | Operations |
| --- | --- |
| First launch | Firebase anonymous sign-in on the phone, then `startSession`, `serverVersion` and `publicConfig` |
| Feed | `feed`, `swipeRecord` or `swipeRecordBatch` |
| Product details and share | `product` |
| Filters and brand explore | `feed` with `FeedInput`, `vendors` |
| Closets tab and closet page | `closets`, `closet`, `closetCreate`, `closetAddItem`, `closetRemoveItem`, `closetInvite`, `closetJoin`, `closetLeave`, `closetAddToCart` |
| Cart | `cart`, `cartAdd`, `cartSetQuantity`, `cartRemove` |
| Checkout | `addresses`, `addressSave`, `addressDelete`, `serviceability`, `publicConfig` (which payment methods to offer), `orderPlace` |
| Orders | `orders`, `order`, `orderCancel`, `returnRequest` |
| Account | `startSession`, `completeSignUp`, `accountDelete`, `me`, `deviceRegister`, `deviceUnregister` (sign-in, sign-out and token refresh happen in Firebase on the phone) |

### 3.3 Behaviour that must hold

- `feed` returns **10 products**: 7 from the user's strongest category, 3 from others; unseen, approved, with available stock (the `feed_eligible` flag), embedding present (`02`, flow C2). `explanation` is a short human-readable reason.
- `swipeRecord` is idempotent on `clientEventId`; it never returns user vectors.
- `startSession` is the only operation that creates users. It is idempotent and safe when two calls arrive together.
- `completeSignUp` works only for the signed-in guest, only after a Google sign-in, or an email and password sign-in whose email is verified (or phone, if enabled), made in the last 5 minutes, takes the phone and email only from the verified token, and records the terms and privacy consent.
- `accountDelete` needs a sign-in made in the last 5 minutes. The old token stops working at once, and the Firebase user is removed afterwards.
- A missing, expired or bad token never breaks a public operation; it is only judged when a protected field uses it. `unauthenticated` carries a `reason` the app acts on: `expired` means refresh the Firebase token and retry once, anything else means sign in again.
- `closetJoin` takes a share token (a revocable invite), not a closet id.
- **Closets (built in Phase 4).** All closet operations need a signed-in customer (`signup_required` for guests). A closet that is missing and one you are not a member of both answer `not_found`. An invite lasts 14 days and up to 20 uses (a person who is already a member does not use one); `closetInviteRevoke` is owner only (`not_owner` otherwise). `closetLeave` is safe to repeat; the owner leaving passes ownership to the longest-standing member, and the last member leaving deletes the closet. Limits: 50 closets per person (`closet_limit`), 500 items (`closet_full`), 20 members (`closet_full`), 10 active invites (`too_many_invites`). `closetAddItem` adds to several closets or none. Members who deleted their account are not listed or counted.
- **Cart (built in Phase 4).** Quantity is 1 to 20 per line (`quantity_limit` when adding would pass 20) and at most 50 lines (`cart_full`). The subtotal is always computed on the server from current catalog prices; nothing is stored on the line. Every cart write locks the person's cart, so two taps arriving together both count. `cartRemove` of a line that is already gone succeeds. Scraped products cannot be bought here (`not_buyable`). Lines whose product was hidden or whose variant was removed are left out of the cart.
- `closetAddToCart` adds one of each product, leaves lines already in the cart alone, and is all or nothing: if any product has several sizes or is not buyable it fails with `cannot_add_to_cart` and `extensions.extra` lists `needsVariant`, `notBuyable` and `vendorNotApproved` (the vendor is suspended or otherwise not approved) product ids, so the app can ask for a size. Taste signal is not trained from closet activity; the app sends a `save` swipe once.
- Error codes added in Phase 4: `closet_limit`, `closet_full`, `too_many_invites`, `not_owner`, `quantity_limit`, `cart_full`, `not_buyable`, `cannot_add_to_cart`, `signup_required`, `rate_limited` (closet writes 60 per minute, joins 10 per minute, cart writes 120 per minute).
- **`orderPlace` is one core transaction:** it checks the signed-in user, address, pincode and cart; reads prices and the vendor's commission rate from the catalog copy and stores the catalog versions used; locks the variant `inventory` rows in ascending id order and reserves stock; creates one order per vendor with items, reservations, status events and outbox rows; for `ONLINE` it also creates the Razorpay order and returns the `payment` payload; then clears the cart and records an `order` swipe. It returns `stock_unavailable` for any variant that is short, and `online_payments_disabled` when the switch is off. **It never calls the vendor-admin service**, so checkout works while that service is down.
- **Orders (built in Phase 5).** `orderPlace(input, idempotencyKey)` is one transaction. It locks the person's row (one checkout at a time); returns the orders of an earlier checkout that used the same key (the first request wins even if the cart or address differ now, and no `idempotency_conflict` is raised); checks the address is theirs and serviceable; reads the cart and the catalog prices as they are now; locks the stock rows in ascending variant id order and checks every line; then creates one order per vendor (items with the title, size, price and return policy as they were, a status history, stock reservations, an `order.placed` outbox fact), empties the cart, and after the commit records an `order` swipe (which never fails the order). `stock_unavailable` lists every short line with `wanted` and `available`; nothing is reserved unless all lines can be served. Order numbers are `SHZ-<year>-<six digits>`. `orders(cursor, limit)` is newest first, 20 by default, at most 50 (`validation_error` otherwise); `order(id)` is null for another person's order. The delivery fee is `ORDER_DELIVERY_FEE_PAISE` per order (default 0), commission is taken once on the goods subtotal, and the vendor's net is the subtotal minus commission.
- **Order changes.** The customer cancels with `orderCancel` while the order is `placed` or `confirmed`; later it answers `not_cancellable` with `from` and `to`; cancelling again returns the cancelled order. The vendor and admin actions are services that phase 6 will expose: `order_confirm` (an online order must be paid first: `payment_pending`), `order_ship` (courier and tracking; takes the stock off the shelf), `order_deliver`, `order_cancel_by` (a reason is required). Every change goes through one function that locks the order, checks who may move it where (`shazlo/orders/states.py`), bumps `version`, and writes the history row and the outbox fact in the same transaction. A move to the status the order already has changes nothing.
- **Returns.** `returnRequest(orderId, itemIds, reason)` covers whole lines of a delivered order, only for items whose product allowed returns, inside the window the item had when it was bought, counted from delivery. One open return per order. The vendor approves (the units go back on the shelf and the order becomes `returned`) or declines with a reason (the order goes back to `delivered`, and the customer may ask again).
- **Money.** Cash and UPI on delivery are marked collected by an admin after delivery, for exactly the order total. A refund can never be more than what was paid minus refunds already pending or done. Cancelling an order that was paid creates the full refund. An approved return ends as `refunded` once at least the value of the returned goods has been refunded (a smaller goodwill refund does not close it); `order_close_returned` closes a returned order that has nothing to refund, and refuses with `refund_due` while paid money is still owed. The payment status only moves forward (pending to paid or failed, paid to refunded).
- **Online payment (Razorpay), off by default** (`ONLINE_PAYMENTS_ENABLED`; also `USE_RAZORPAY` and the three keys, and the server refuses to start with the switch on and a key missing). `orderPlace` with `ONLINE` returns `payment { provider razorpayOrderId amountPaise keyId }`: one Razorpay order for the whole checkout, with a pending payment per vendor order. `POST /api/v1/webhooks/razorpay` checks the signature of the raw body (HMAC-SHA256 with the webhook secret), stores each event by its id so a replay does nothing, and handles `payment.captured` (marks every order of the checkout paid; an amount that is not the sum asked is not accepted; a capture for an order already cancelled is refunded in full and logged as an error), `payment.failed` and `refund.processed`. Only the webhook marks an order paid. Starting a payment is serialised per person; a failed attempt can be retried on the same Razorpay order. Online refunds are claimed and sent once (Razorpay is asked whether it already holds a refund with our id), and a sweep every ten minutes sends any that never left; a captured amount that does not match is not accepted and is reported by an hourly job. The Razorpay calls are written from its public documentation and have not been run against a Razorpay account.
- **Timers** (Celery beat): one reminder to the vendor after 12 hours unconfirmed; automatic cancel after 48 hours; an unpaid online order is cancelled after 15 minutes, after asking Razorpay whether it was paid after all (if Razorpay cannot be asked the order is left alone); an hourly safety sweep for stock still held by a cancelled order. Settings: `ORDER_CONFIRM_REMINDER_HOURS`, `ORDER_AUTO_CANCEL_HOURS`, `ONLINE_PAYMENT_TIMEOUT_MINUTES`.
- **Push notifications** (Firebase Cloud Messaging, `USE_FCM`, off by default: messages are only logged): placed, confirmed, shipped, delivered, cancelled, return requested, approved or declined, online payment received, refund sent. They hold the order number and the shop's name only, are sent after the commit, one task per phone, and a push failure never affects an order. The FCM call is written from its public documentation and has not been run against a Firebase project.
- **Error codes added in Phase 5:** `cart_empty`, `cart_changed`, `catalog_updating`, `return_not_allowed`, `payment_unavailable`, `not_cancellable`, `invalid_transition` (with `from` and `to`), `payment_pending`, `online_payments_disabled`, `stock_unavailable`, `not_serviceable`. Service-level codes for phase 6 to map: `stale_version` and `below_reserved` (stock count; this document's `version_conflict` and `stock_below_reserved`), `amount_mismatch`, `not_delivered`, `online_payment`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `invalid_payment_state`, `already_decided`, `refund_due`. Rate limits: `orderPlace` 10 a minute, order cancel and return 30 a minute.
- **Vendor state (Phase 6).** Core keeps each vendor's status and commission rate from `vendor.status_changed` and `vendor.commission_changed` events. A vendor with no record counts as approved. A vendor that is not approved disappears from the feed and from product reads; `cartAdd`, `closetAddToCart` and `orderPlace` refuse its lines with `vendor_not_approved` (`extra.productId`, `extra.variantIds` or `extensions.extra.vendorNotApproved`; an `orderPlace` with any such line fails as a whole), and the vendor-admin `confirm` command refuses its waiting orders. Shipping, cancelling and returns still work. The code's HTTP status on the internal API is 403 (table above).

## 4. Public API (REST, no login) `[MVP]`

| Method and path | Service | Purpose | Key input | Success | Notable errors |
| --- | --- | --- | --- | --- | --- |
| `POST /api/v1/public/vendor-applications` | vendor-admin | Website vendor application (replaces the Google Form and the legacy Node service) | `brand_name`, `owner_name`, `phone`, `email`, `city`, `instagram_or_website`, `product_types[]`, `price_min_paise`, `price_max_paise`, `about`, a spam-check token | `201 {id, status: "applied"}` | `validation_error`, `rate_limited`; a duplicate application returns the existing id |
| `GET /v1/public/closet-invites/{token}` (MVP: `GET /v1/public/closets/{id}`) | core | Preview for the closet landing page | none | `{closet_name, item_count, previews[] (3 or 4 images)}` | `not_found` (also when revoked or expired) |
| `GET /v1/public/products/{id}` | core | Preview for the product landing page; approved items only; reads the catalog copy | none | `{title, vendor_name, price_paise, image_url}` | `not_found` |
| `GET /v1/public/config` | core | Minimum app version, launch cities, `online_payments_enabled`, `payment_methods`, feature flags | none | `{min_app_version, serviceable_pincodes_hint, online_payments_enabled, payment_methods[], flags}` | none |
| `GET /v1/serviceability?pincode=` | core | Is delivery available (launch pincode list) | `pincode` | `{serviceable}` | none |
| `POST /v1/public/contact` | core | Website contact form | `name`, `email`, `message` | `202` | `rate_limited` |
| `GET /healthz` | both | Liveness | none | `{status: "ok"}` | none |
| `GET /readyz` | both | Readiness | none | Core: `{status, postgres, redis_state}`. Vendor-admin: `{status, postgres}`. `503` when degraded | none |

`online_payments_enabled` is a **core setting** (the single switch); the vendor-admin service never decides it. `/readyz` does not fail because the other service is down.

## 5. Vendor portal API (REST, vendor-admin) `[MVP]`

All routes need a **vendor token** (audience `vendor`) and are scoped to the caller's vendor. Roles are those of `vendor_users`: `vendor_owner` can do everything; `vendor_staff` cannot manage the team, policy or statements. The React portal calls this API; its client is generated from the vendor-admin OpenAPI file. The vendor-admin service **reads** orders from its own copy (`vendor_orders`) and **changes** orders or stock only by calling core (section 8); each such route returns the new state from core's response.

### 5.1 Authentication

| Method and path | Purpose | Input | Success |
| --- | --- | --- | --- |
| `POST /api/v1/vendor/auth/login` | Sign in | `identifier` (email or phone), `password` | `{access_token, refresh_token, expires_in, vendor, role}` |
| `POST /api/v1/vendor/auth/refresh` | Rotate tokens | `refresh_token` | New pair |
| `POST /api/v1/vendor/auth/logout` | Revoke the refresh family | `refresh_token` | `204` |
| `POST /api/v1/vendor/auth/accept-invite` | First password after approval or staff invite | `token`, `password` | Tokens |
| `POST /api/v1/vendor/auth/password/forgot` | Start a reset | `identifier` | `202` (always, to avoid revealing accounts) |
| `POST /api/v1/vendor/auth/password/reset` | Finish a reset | `token`, `password` | `204` |

### 5.2 Profile, policy, team

| Method and path | Role | Purpose |
| --- | --- | --- |
| `GET /api/v1/vendor/me` | any | Vendor profile, status, caller's role |
| `PATCH /api/v1/vendor/profile` | owner | Edit name, about, contact, logo |
| `GET`, `PUT /api/v1/vendor/policy` | owner | Return policy (`returnable`, `return_window_days`, `return_shipping_paid_by`, `processing_hours`) |
| `GET`, `POST /api/v1/vendor/locations`; `PATCH`, `DELETE .../{id}` | owner | Pickup addresses |
| `GET`, `POST /api/v1/vendor/team`; `DELETE .../{id}` | owner | Invite or remove staff (`vendor_users`) |

### 5.3 Products and stock

| Method and path | Purpose | Key input | Success and rules |
| --- | --- | --- | --- |
| `GET /api/v1/vendor/products?status=&q=&cursor=` | List own products | filters | `{items[], next_cursor}`; stock shown from the last known core value |
| `POST /api/v1/vendor/products` | Create a **draft** | `title`, `description`, `category`, `gender`, `fabric`, `returnable`, `weight_grams` | `201` product |
| `GET`, `PATCH /api/v1/vendor/products/{id}` | Read or edit | fields | `409 product_not_editable` while in `pending_review`. **Decided:** editing title, description or photos of an `approved` product sends it back to review and takes it off the feed; price edits apply at once and publish an update |
| `POST /api/v1/vendor/products/{id}/submit` | Draft or rejected to `pending_review` | none | Needs 3 or more images and one active variant, else `validation_error` |
| `POST /api/v1/vendor/products/{id}/archive`, `.../restore` | Hide or bring back | none | Status changes recorded; archiving publishes `product.unpublished` |
| `POST /api/v1/vendor/products/{id}/variants`; `PATCH`, `DELETE .../variants/{variant_id}` | Sizes, price | `size`, `color`, `price_paise`, `mrp_paise`, `sku` | Price changes apply at once and publish `product.updated` |
| `PUT /api/v1/vendor/variants/{variant_id}/stock`; `PATCH /api/v1/vendor/variants/stock` (bulk) | **Set stock** | `on_hand`, `expected_version` (bulk: `[{variant_id, on_hand, expected_version}]`) | Calls core `PUT /internal/v1/inventory/...`; `409 stock_below_reserved` or `version_conflict` come from core; returns `{on_hand, reserved, available, version}` |
| `POST /api/v1/vendor/products/{id}/images/presign` | Get an upload URL (Cloudinary signed upload in the MVP) | `content_type`, `size_bytes` | `{upload_url, key, headers}`; limits on type and size |
| `POST /api/v1/vendor/products/{id}/images` | Register an uploaded image | `key`, `angle`, `position` | `201` image |
| `PATCH /api/v1/vendor/products/{id}/images/order`; `DELETE .../images/{image_id}` | Reorder or remove | positions | `200` |

### 5.4 Bulk import

| Method and path | Purpose | Success |
| --- | --- | --- |
| `GET /api/v1/vendor/imports/template.csv` | Download the CSV template | File |
| `POST /api/v1/vendor/imports` | Upload a CSV (file or storage key) | `202 {job_id}` |
| `GET /api/v1/vendor/imports/{job_id}` | Job status | `{status, total_rows, ok_rows, error_rows, errors: [{row, field, message}]}` |

Valid rows become `draft` products; stock columns in the CSV are applied through core once the product is approved. The vendor fixes the rest and re-uploads only those.

### 5.5 Orders, returns, statements

| Method and path | Purpose | Rules |
| --- | --- | --- |
| `GET /api/v1/vendor/orders?status=&cursor=` | Own orders (read copy) | Newest first |
| `GET /api/v1/vendor/orders/{id}` | Detail with items, address, payment method and status | Customer phone is shown only after `confirmed` `[Assumption]` |
| `POST /api/v1/vendor/orders/{id}/confirm` | `placed` to `confirmed` | **Calls core.** `409 payment_pending` for an unpaid `online` order, `invalid_transition`; returns the new order state |
| `POST /api/v1/vendor/orders/{id}/cancel` | Cancel with `reason` | **Calls core.** From `placed` or `confirmed` only; core releases stock |
| `POST /api/v1/vendor/orders/{id}/ship` | `confirmed` to `shipped`; optional `courier_name`, `tracking_ref` | **Calls core.** Core commits the stock reservation |
| `GET /api/v1/vendor/orders/{id}/events` | Status history | From the copy |
| `GET /api/v1/vendor/returns`; `POST .../returns/{id}/approve`, `.../decline` | Return decisions | **Calls core.** `decline` needs a reason |
| `GET /api/v1/vendor/payouts`; `GET .../payouts/{id}` | Monthly statements and lines | Built from the copy; commission shown per order (15% flat for pilot vendors) |
| `GET /api/v1/vendor/analytics/summary?from=&to=` | Views, likes, saves, cart adds, orders per product | Aggregates only `[Target]` (swipe data lives in core, so this needs an export from core) |

`delivered` and "payment collected" are set by an admin (calls core) in the MVP and by the courier webhook in the target. A vendor who does not confirm within 4 business hours is reminded (core emits `order.confirmation_overdue`, vendor-admin emails), then core auto-cancels the order (decided).

## 6. Admin API (REST, vendor-admin) `[MVP]`

Role `admin` only, using an **admin token** (audience `vendor`, separate accounts from vendor users). Every action writes an `audit_log` row. Admin accounts are created by an engineer. SQLAdmin offers screens for vendors, products, users and audit; **order operations are portal admin pages that call this API, which calls core**.

| Method and path | Purpose | Input |
| --- | --- | --- |
| `POST /api/v1/admin/auth/login`, `.../refresh`, `.../logout` | Admin session | `email`, `password` (second factor `[Target]`) |
| `GET /api/v1/admin/vendors?status=` | Review queue | filters |
| `POST /api/v1/admin/vendors/{id}/approve` | `under_review` to `approved`; creates the owner `vendor_users` row, sends the invite, publishes `vendor.status_changed` | `commission_bps` (default 1500), `agreement_ref` |
| `POST /api/v1/admin/vendors/{id}/reject`; `.../suspend`; `.../reactivate` | Status changes (suspend hides the vendor's items in core through the event) | `reason` |
| `PATCH /api/v1/admin/vendors/{id}/commission` | Change a vendor's commission for future orders; publishes `vendor.commission_changed` | `commission_bps` |
| `GET /api/v1/admin/products?status=pending_review` | Moderation queue | filters |
| `POST /api/v1/admin/products/{id}/approve` | `pending_review` to `approved`; writes `product.published` to the outbox (core then embeds it) | none |
| `POST /api/v1/admin/products/{id}/reject` | To `rejected` | `reason_code`, `reason` |
| `GET /api/v1/admin/orders?status=` | All orders (read copy) | filters |
| `POST /api/v1/admin/orders/{id}/deliver` | **Calls core:** mark delivered | `note` |
| `POST /api/v1/admin/orders/{id}/cancel` | **Calls core:** admin cancel | `reason` |
| `POST /api/v1/admin/orders/{id}/payment-collected` | **Calls core:** mark cash or UPI on delivery collected | `amount_paise`, `reference` |
| `POST /api/v1/admin/orders/{id}/delivery` | **Calls core:** record courier and tracking | `courier_name`, `tracking_ref` |
| `POST /api/v1/admin/orders/{id}/refund` | **Calls core:** record or issue a refund (core calls Razorpay for online payments) | `amount_paise`, `reason` |
| `GET /api/v1/admin/outbox?status=failed`; `POST .../outbox/{id}/retry` | See and retry undelivered events | filters |
| `POST /api/v1/admin/resync` | Re-emit `product.*`, `vendor.*` events for given ids or everything | `kind`, `ids[]` |
| `GET /api/v1/admin/audit-log?entity_type=&entity_id=` | Audit trail | filters |

## 7. Webhooks

| Path | Service | From | Events | Verification | Status |
| --- | --- | --- | --- | --- | --- |
| `POST /v1/webhooks/razorpay` | **core** | Razorpay | `payment.captured`, `payment.failed`, `refund.processed` | Signature header checked; event ids stored in `webhook_events` so repeats do nothing | `[MVP]` built; ignored unless `online_payments_enabled` |
| `POST /api/v1/webhooks/whatsapp` | vendor-admin | WhatsApp provider | Delivery receipts; inbound replies such as "CONFIRM 123" `[Assumption]` (a reply becomes a command to core) | Provider signature or shared secret | `[Target]` |
| `POST /api/v1/webhooks/courier` | vendor-admin | Courier partner | Pickup, in transit, delivered, failed (each becomes a command to core) | Shared secret | `[Target]` |

Handlers answer quickly (`200`) and do the work in a job. **Only the verified Razorpay webhook, handled in core, marks an online order paid**; Razorpay is never called from the vendor-admin service.

## 8. Internal API and events (between the services) `[MVP]`

Not public. Defined as OpenAPI and JSON Schema files in `contracts/` (owned by the portal repo, pinned copy in core). Background in `architecture.md` section 5.

### 8.1 Authentication

A signature has to cover everything that gives a request its meaning, and a captured request must not work twice. Every internal request and event delivery carries:

| Header | Value |
| --- | --- |
| `X-Service` | `core` or `vendor` (the sender) |
| `X-Timestamp` | Unix seconds, plain ASCII digits |
| `X-Nonce` | A random value made up for every attempt, retries included: 16 to 64 characters from `A-Z a-z 0-9 _ -` (for example `secrets.token_urlsafe(24)`) |
| `X-Signature` | Lower-case hex `HMAC_SHA256(secret_for_that_direction, text)`, where `text` is defined below |
| `X-Actor` (commands only) | `vendor_user:<id>` or `admin_user:<id>`, recorded in core's status events and audit log |
| `Idempotency-Key` (where section 8.2 says so) | At most 100 characters, different for every command |
| `X-Request-Id` | Optional trace id for following one call across both services. Core makes one when it is missing. It is **not** signed and nothing is decided by it |

**The signed text.** Ten values, encoded as UTF-8 and joined by a line feed (U+000A), in this order:

| # | Value |
| --- | --- |
| 1 | The literal `shazlo-internal-v2`, so the scheme can change later without being mistaken for this one |
| 2 | `X-Timestamp` |
| 3 | The HTTP method, upper case |
| 4 | The path, percent-encoded: `urllib.parse.quote(path, safe="/")` applied to the path as the server decoded it, so a line feed in a path can never look like a field boundary |
| 5 | The query: `parse_qsl(query, keep_blank_values=True)`, the pairs ordered by name only (pairs that share a name keep their order, because for them the order is part of the meaning), written out again with `urlencode`. Empty if there is no query |
| 6 | The lower-case hex SHA-256 of the raw body (of nothing, for a request with no body) |
| 7 | `X-Service` |
| 8 | `X-Actor`, or empty if the header is absent |
| 9 | `Idempotency-Key` with surrounding spaces trimmed, or empty if absent |
| 10 | `X-Nonce` |

The text has no line feed at the end, and an empty value leaves an empty line. A value that holds a line feed cannot be signed: Core refuses it. In Python:

```python
import hashlib, hmac
from urllib.parse import parse_qsl, quote, urlencode

def signature(secret, timestamp, method, path, query, body, service, actor, key, nonce):
    pairs = sorted(parse_qsl(query, keep_blank_values=True), key=lambda pair: pair[0])
    text = "\n".join([
        "shazlo-internal-v2", str(timestamp), method.upper(), quote(path, safe="/"),
        urlencode(pairs), hashlib.sha256(body).hexdigest(), service, actor, key, nonce,
    ])
    return hmac.new(secret.encode(), text.encode(), hashlib.sha256).hexdigest()
```

**Worked example 1, a command.** With the secret `whsec-test-0123456789` (an example, never a real one), a refund sent at `X-Timestamp: 1731400000`:

```
POST /internal/v1/orders/9b2f0c5e-6f43-4f5e-9a47-0d6f5f3b1c21/refund
X-Service: vendor
X-Actor: admin_user:aaaaaaaa-0000-4000-8000-000000000001
Idempotency-Key: refund-1
X-Nonce: n7Qp2xK9mT4vB8cLzR1wYe
body: {"amount_paise":100,"reason":"goodwill"}
```

signs this text (the empty fifth line is the empty query):

```
shazlo-internal-v2
1731400000
POST
/internal/v1/orders/9b2f0c5e-6f43-4f5e-9a47-0d6f5f3b1c21/refund

b6b83673cd64e05f8bcf71c1dde0b2bbb7afcabc8585e391d0d7d4a5fc0126b5
vendor
admin_user:aaaaaaaa-0000-4000-8000-000000000001
refund-1
n7Qp2xK9mT4vB8cLzR1wYe
```

and the signature is `fa8305b6cb3bc0d481bb7b37575c8dcc5f6e0497c3e1b5a8adb1985970aad38e`.

**Worked example 2, a read.** `GET /internal/v1/versions?kind=order&cursor=abc%3D`, same secret and timestamp, no body, no actor, no key, `X-Nonce: Zk3uV9sH1qL7dN5pXa2WcM8r`. The query is written in order of name, so the text is

```
shazlo-internal-v2
1731400000
GET
/internal/v1/versions
cursor=abc%3D&kind=order
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
vendor


Zk3uV9sH1qL7dN5pXa2WcM8r
```

(two empty lines: no actor, no key) and the signature is `d52e7cad1ae2d6b7af0da3049d38a3198644250ae3726a6d0e92dcc602bd13aa`. Both examples are tests in `shazlo/core/tests/test_signing.py`, computed with the standard library alone, so a second implementation can check itself against them.

**What the receiver does, in this order.** It checks `X-Service`, the timestamp (plain digits, within 60 seconds of its own clock either way) and the shape of the nonce; then the signature, in constant time; and only then it records the nonce (Redis `SET key 1 NX EX`, kept for twice the allowed skew plus 5 seconds, 125 seconds at the default). A nonce seen before is refused, so a captured request is good once, and a forged request never uses up a nonce. Only a request that passes all of this counts against the rate limit (section 9). Every refusal is the same `401 unauthenticated` body, so a caller learns nothing about which check failed; the reason goes to the log, never the signature or the nonce. If core cannot reach the store that remembers nonces it cannot tell a replay from a first call, so it refuses with `503 service_unavailable` and does nothing.

**What the sender must do.** Make a new nonce for every attempt, including a retry of the same command (a retry keeps its `Idempotency-Key`, which is what makes it safe); sign the `Idempotency-Key` and `X-Actor` exactly as sent; never reuse a headers set. After a `401` do not resend the same request (its nonce may be spent; check the clock and the secret). After a `429` or a `503`, wait and send again with a new nonce. `X-Request-Id` can be left out.

There is one secret per direction, and production refuses to start if the two are equal (a request core sent, if captured, would otherwise be a valid request to core). Internal routes never accept user tokens and are reachable only on the Docker network (`architecture.md` section 10).

**Rotating the secret from vendor-admin to core** (`INTERNAL_HMAC_SECRET_INBOUND`), without a moment of refused calls:

1. Make a new secret of at least 32 characters.
2. On core, set `INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS` to the old secret and `INTERNAL_HMAC_SECRET_INBOUND` to the new one, and deploy. Core now accepts a signature made with either, and logs `internal call signed with the previous secret` for each call that still uses the old one. Production refuses to start if the previous secret is shorter than 32 characters or equals either current secret.
3. Deploy vendor-admin with the new secret.
4. When that log line has stopped, clear `INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS` and deploy core. The old secret is refused from then on.

The other direction (`INTERNAL_HMAC_SECRET_OUTBOUND`, core to vendor-admin) rotates the same way, with the previous secret held by the vendor-admin side, which is the receiver there.

### 8.2 Commands: vendor-admin to core (synchronous)

| Method and path | Purpose | Request | Response and errors |
| --- | --- | --- | --- |
| `PUT /internal/v1/inventory/{variant_id}` | Set `on_hand` for one variant | `on_hand`, `expected_version` | `200 {variant_id, on_hand, reserved, available, version}`. Errors: `stock_below_reserved`, `version_conflict`, `not_found` |
| `POST /internal/v1/inventory/bulk` | Set many | `[{variant_id, on_hand, expected_version}]` | `200` per-row results |
| `POST /internal/v1/orders/{id}/confirm` | `placed` to `confirmed` | `vendor_id` | `200` order state. Errors: `not_found` (also wrong vendor), `invalid_transition`, `payment_pending`, `vendor_not_approved` |
| `POST /internal/v1/orders/{id}/ship` | `confirmed` to `shipped` | `vendor_id`, `courier_name`, `tracking_ref` | `200`; commits the reservation |
| `POST /internal/v1/orders/{id}/cancel` | Vendor or admin cancel | `reason`, optional `vendor_id` | `200`; releases stock; starts a refund when money was taken |
| `POST /internal/v1/orders/{id}/deliver` | Admin: delivered | `note` | `200` |
| `POST /internal/v1/orders/{id}/payment-collected` | Admin: cash or UPI collected | `amount_paise`, `reference` | `200`; `payment_status = paid` |
| `POST /internal/v1/orders/{id}/delivery` | Admin: courier details | `courier_name`, `tracking_ref` | `200` |
| `POST /internal/v1/orders/{id}/refund` | Admin refund | `amount_paise`, `reason` | `202`; Razorpay called for online payments |
| `POST /internal/v1/returns/{id}/decision` | Vendor decision on a return | `decision` (`approve`, `decline`), `reason` | `200` |
| `GET /internal/v1/versions?kind=order,inventory&cursor=` | Current versions for reconciliation | filters | `{items [{kind, id, version}], next_cursor}` |
| `POST /internal/v1/resend` | Admin: ask core to re-emit order events (a vendor user gets `403 forbidden`; needs `X-Actor`, an `admin_user:<id>` such as the nightly job's service account, and an `Idempotency-Key`) | `kind`, `ids[]` | `202` |

Every command carries an `Idempotency-Key` where repeating would matter (refund, payment collected, stock bulk, resend); only successful answers are kept, for a week. A key belongs to one route and the id in its path (however the id is written), and to the actor who used it: the same key with another body or another `X-Actor` is `409 idempotency_conflict`, and the same command written with its keys in another order is still the same request. Every command also carries `X-Actor`; a vendor user must send its `vendor_id` and is limited to that vendor's orders and stock. Repeating a state change on an order that is already in that state returns the order with `200`. `/resend` raises each order's version by one and sends a fresh full `order.placed`. Built in Phase 6 (the routes, the idempotency table `idempotency_keys` in the `api` app, and `shazlo/api/internal/`). Timeouts: 3 seconds; on timeout vendor-admin returns `service_unavailable` to the portal and changes nothing.

### 8.3 Event delivery

Both services expose `POST /internal/v1/events` (same signing). Body is the envelope `{event_id, type, version, occurred_at, producer, payload}`. Response `200 {status}` where status is `accepted`, `duplicate` or `stale`. Any `5xx` or timeout makes the sender retry from its outbox with backoff (1 minute, 5 minutes, 30 minutes, 2 hours, 12 hours), then mark the row `failed` and alert.

### 8.4 Event catalog

| Event | From to | Payload fields | Receiver action |
| --- | --- | --- | --- |
| `product.published`, `product.updated` | vendor-admin to core | `product_id`, `vendor_id`, `vendor_name`, `commission_bps`, `title`, `description`, `category_slug`, `category_name`, `gender`, `fabric`, `attributes`, `min_price_paise`, `max_price_paise`, `images [{url, angle, position}]`, `variants [{variant_id, size, color, price_paise, mrp_paise, is_active}]`, `returnable`, `return_window_days`, `version` | Upsert `catalog_items` (`status = approved`); create `inventory` rows for new variants (zero stock until the vendor sets it); schedule the embedding; `feed_eligible` becomes true when the embedding exists and a variant has available stock |
| `product.unpublished` | vendor-admin to core | `product_id`, `reason` (`archived`, `back_in_review`, `rejected_after_approval`, `vendor_suspended`), `version` | `status = hidden`, `feed_eligible = false` |
| `vendor.status_changed` | vendor-admin to core | `vendor_id`, `status`, `version` | Hide or show that vendor's items; block checkout for a suspended vendor |
| `vendor.commission_changed` | vendor-admin to core | `vendor_id`, `commission_bps`, `effective_from`, `version` | Update the rate used for new orders |
| `order.placed` | core to vendor-admin | Full order snapshot: ids, vendor, customer id, name, phone, address, items, prices, totals, commission, payment method and status, timers, `version` | Insert `vendor_orders` and items; email the vendor |
| `order.status_changed` | core to vendor-admin | `order_id`, `number`, `vendor_id`, `from_status`, `to_status`, `payment_status`, `reason`, `occurred_at`, `version` | Update the copy; notify the vendor if needed |
| `payment.captured`, `payment.refunded` | core to vendor-admin | `order_ids`, `amount_paise`, `reference`, `occurred_at` | Mark payment state on the copy; feeds statements |
| `order.confirmation_overdue` | core to vendor-admin | `order_id`, `vendor_id`, `due_at` | Send the reminder email |
| `customer.deleted` | core to vendor-admin | `customer_id` | Blank name, phone and address on that customer's orders |

Rules: events are add-only (adding a field is allowed; removing one needs a new `type` version); the receiver ignores an event whose `version` is not higher than the stored one (for a vendor, Core keeps one version for status events and a separate one for commission events, and once it holds a vendor's rate that rate wins over the copy inside a later `product.published`); ordering between different entities is not guaranteed and must not be assumed. The customer push notification is sent by **core** at the moment it changes an order status; it does not depend on any event.

## 9. Rate limits and idempotency

| Operation | Service | Limit (per) | Idempotency |
| --- | --- | --- | --- |
| `startSession` | core | 30 per hour per IP and 10 per minute per person | Safe to repeat: the same person gets the same account |
| `completeSignUp` | core | 10 per hour per person | n/a |
| `accountDelete` | core | 5 per day per person | n/a |
| Vendor `login` | vendor-admin | 10 per minute per IP and 5 per hour per account | n/a |
| Admin `login` | vendor-admin | 5 per minute per IP | n/a |
| `POST /public/vendor-applications` | vendor-admin | 5 per hour per IP; one open application per email | Same email returns the existing application |
| `POST /public/contact` | core | 5 per hour per IP | n/a |
| `swipeRecord` | core | 300 per minute per user | `clientEventId` |
| `orderPlace` | core | 10 per hour per user | `Idempotency-Key` (required), unique per customer |
| Razorpay webhook | core | Provider IPs only plus signature | Event id |
| Image presign | vendor-admin | 60 per hour per vendor | n/a |
| Stock set | vendor-admin | 120 per minute per vendor | `expected_version` |
| Internal API | both | 600 per minute per direction | Command key, `event_id` |
| Others | each | 120 per minute per user | Optional `Idempotency-Key` |

These numbers are starting values `[Assumption]`; Cloudflare rules add a first layer.

## 10. MVP slice `[MVP]`

The MVP keeps the **app on REST** at today's `/v1` routes on **core** and adds the commerce, public and webhook routes at paths that match this design (only the prefix changes later). Checkout, orders and stock are core routes with no call to the vendor-admin service. The vendor portal, admin and vendor application are on the **vendor-admin** service from the start; its order and stock routes call core. The full list, exact field names and schedule are in `06-mvp-slice-and-migration.md`. App operations map to today's routes as follows:

| App operation (target) | Today's REST route `[As-is]` on core |
| --- | --- |
| `startSession` | `POST /v1/auth/shadow` |
| `completeSignUp` | `POST /v1/auth/signup` |
| (none) | `POST /v1/auth/login`, `POST /v1/auth/google-login`: replaced by Firebase sign-in on the phone |
| `accountDelete` | `POST /v1/auth/delete` (also emits `customer.deleted`) |
| `feed` | `POST /v1/items/getinitial` |
| `product` and lists | `GET /v1/items/getall` |
| `swipeRecord` | `POST /v1/user/swipes` |
| `closets`, `closetCreate`, `closetAddItem`, `closetJoin`, `closetLeave`, `closetRemoveItem`, `closetAddToCart` | `GET /v1/closets/<user_id>/`, `POST /v1/closets/create/`, `add-item/`, `add-collab`, `delete`, `delete-item`, `add-to-cart` |
| `cart`, `cartAdd`, `cartRemove` | `GET /v1/cart/<user_id>/`, `POST /v1/cart/add/`, `POST /v1/cart/remove/` |
| `addresses`, `addressSave` | `GET /v1/address/<user_id>/`, `POST /v1/address/` |
| `deviceRegister` | `POST /v1/user/register_fcm` |
| `orders`, `order` | `GET /v1/order/user/<user_id>` becomes `GET /v1/orders/`, `GET /v1/orders/{id}/` |
| `orderPlace` | `POST /v1/order-db/` is retired; new `POST /v1/orders/` (a single core transaction) |
| `orderCancel` | new `POST /v1/orders/{id}/cancel/` |
| `publicConfig`, `serviceability` | new `GET /v1/public/config`, `GET /v1/serviceability` |
| Razorpay webhook | new `POST /v1/webhooks/razorpay` (inactive while the switch is off) |

In the MVP these routes also stop trusting `user_id` from the request body (the token identifies the user), which changes the request bodies; the app and core are released together. Vendor and admin routes have no legacy: they are new in the vendor-admin service.

## 11. Security checklist for the APIs

- Tokens on every route except the public list, webhooks (signed), internal routes (HMAC) and health.
- Separate signing keys for core and vendor-admin; audience checked on every request; a customer token cannot call the vendor-admin service and a vendor token cannot call core.
- Razorpay secret and webhook secret exist **only in core's** settings; the vendor-admin service has no payment credentials.
- CORS allow-list: on vendor-admin only the portal and admin origins; on core only the website's swipe-demo origin; mobile apps do not use CORS.
- No CSRF tokens needed for bearer-token APIs; SQLAdmin keeps its own session and CSRF protection and sits behind Cloudflare Access.
- Presigned or signed upload URLs expire in minutes and are locked to the declared type and size.
- Webhook bodies are verified before parsing; events are stored once.
- Internal HMAC over the method, path, query, body, sender, actor, idempotency key and a one-time nonce (section 8.1), with a 60 second window and a different secret per direction; a replayed nonce is refused, and if the nonce store is down core refuses (503) rather than guess; `/internal/*` blocked on every public hostname and reachable only on the Docker network; commands record `X-Actor` in core's audit log.
- GraphQL (core): persisted queries, depth and alias limits, no introspection in production.
- Logs never contain passwords, tokens, HMAC secrets, card or payment details, or message bodies; `X-Request-Id` is the shared trace key.

## 12. Testing and clients

- Typed clients are generated: GraphQL types for the app (schema export plus codegen), an OpenAPI client for the portal (from the vendor-admin OpenAPI file).
- **Contract tests** run in CI in both repos against `schema.graphql`, the vendor-admin `openapi.json`, `internal-api.openapi.json` and the event JSON Schemas. Vendor-admin tests call a stub core built from the contract; core tests post sample events to a stub vendor-admin receiver.
- **Concurrency tests** in core: many parallel checkouts for the last unit; webhook replay; the same `Idempotency-Key` twice.
- An **end-to-end script** on staging places an order, confirms and ships it through the vendor-admin API, marks it delivered and collected, and checks both services' copies and the customer push; it runs before each release.
- Each endpoint has tests for success, wrong role or wrong audience, someone else's object (expects 404), bad input, and (for writes) a repeat with the same idempotency key.

## 13. Open items

Final REST versus GraphQL for the app (core only); the portal fallback; WhatsApp inbound replies as a confirm channel; customer return endpoints on the MVP; share links by invite token versus closet id during the transition; whether the unpaid online order window is 15 minutes; stock reservation expiry for cash orders (Q40); admin order screens UI (Q38). Tracked in `open-questions.md`. Decided and closed: commerce and stock in core, vendor identity separate, portal in React, product edit review rules, commission (15%), return window (7 days), confirmation window (4 business hours).
