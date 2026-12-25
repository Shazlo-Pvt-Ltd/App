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
| Headers | `X-Request-Id` (returned on every response and **passed on to the other service** so one request can be traced across both), `X-App-Version` (sent by the app), `X-Firebase-AppCheck` (sent by the app on every request: the Firebase App Check token, section 11), `Idempotency-Key` (required on order placement, optional on other writes) |
| Errors (REST, both services) | `{"message": "...", "extra": {"code": "...", "fields": {...}}}` with the HTTP status below |
| Errors (GraphQL) | A GraphQL error with `extensions: {code, extra}` |
| Unknown or someone else's object | `404`, never `403` |
| Rate limits | 429 with `Retry-After`; limits in section 9 |
| Versioning | Additive changes in place; breaking changes get a new path version; GraphQL fields are deprecated first and removed only after old app versions are gone |
| Contracts | Core: committed `schema.graphql` (and the REST `openapi.json` for the MVP routes). Vendor-admin: `openapi.json` for the vendor, admin and public routes. **Internal API and event schemas** live in `contracts/` in the portal repo, with a pinned copy in the core repo (`architecture.md` section 10.2). CI fails when any of them is stale or has a breaking change |

**Error codes** (`extra.code`; owner is the service that raises it):

| Code | HTTP | Owner | When |
| --- | --- | --- | --- |
| `unauthenticated` | 401 | both | Missing, expired or wrong-audience token, or a bad internal signature. On the customer app API core adds `extra.reason`: `missing`, `expired`, `invalid`, `provider_not_allowed`, `no_account` (call `startSession`), `account_deleted`, `revoked`. On the internal API the body is always exactly `{"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}`, whatever failed (the reason goes to core's log only) |
| `sign_in_stale` | 401 | core | A sensitive call (`completeSignUp`, `accountDelete`) with a sign-in older than 5 minutes; sign in again (for email and password, re-authenticate with the password) and retry |
| `signup_required` | 403 | core | A guest used a customer-only operation |
| `already_signed_up` | 409 | core | `completeSignUp` by someone who is already a customer |
| `verification_required` | 422 | core | `completeSignUp` without a verified phone or email (an anonymous sign-in proves nothing) |
| `email_not_verified` | 422 | core | `completeSignUp` with an email and password account whose email is not verified yet: send the verification email, and refresh the token once the link has been clicked |
| `consent_required` | 422 | core | Terms or privacy version missing or too long |
| `consent_outdated` | 422 | core | `completeSignUp` with a terms or privacy version other than the current one in `publicConfig`: show the current text and send its version |
| `age_below_minimum` | 422 | core | `completeSignUp` with a birth year that means the person may be under 13 this year (only the year is known, so the rule takes the younger end) |
| `forbidden` | 403 | core | Internal API: a vendor user called an admin-only command (`deliver`, `delivery`, `payment-collected`, `refund`, `close-return`, `resend`) |
| `not_found` | 404 | both | Unknown id, or not yours |
| `validation_error` | 422 | both | Bad input; `extra.fields` lists problems. The internal API also gives `extra.problems`, a list of schema problems (section 8.5) |
| `invalid_event` | 422 | core | An event payload that breaks a rule or limit (section 8.3); nothing is stored |
| `unknown_event_type` | 422 | core | An event type core does not accept from the vendor-admin service |
| `invalid_transition` | 409 | core (orders), vendor-admin (products, vendors) | Status change not allowed from the current status; internal API: `extra.from`, `extra.to` |
| `already_decided` | 409 | core | A return was already decided the other way |
| `not_delivered` | 409 | core | Payment collected on an order that is not delivered; `extra.status` |
| `amount_mismatch` | 409 | core | Payment collected for an amount that is not the order total; `extra.expected` |
| `online_payment` | 409 | core | Payment collected by hand for an online order: the payment provider records those |
| `invalid_payment_state` | 409 | core | A payment status change that is not allowed (money only moves forward: pending to paid or failed, paid to refunded; a refunded payment is final); `extra.from`, `extra.to` |
| `nothing_to_refund` | 409 | core | Refund for an order with no money paid |
| `refund_too_large` | 409 | core | Refund of more than is still refundable; `extra.refundable` |
| `refund_not_pending` | 409 | core | Completing a refund that is not pending; `extra.status` (`close-return`): refund it instead |
| `second_payment_refund_failed` | 409 | core | A refund asked for while a second payment's failed refund has not been sent again (Django admin, Refunds) |
| `refund_sent_by_provider` | 409 | core | Completing by hand an online refund the payment provider sends (a service rule: no internal command raises it today) |
| `refund_due` | 409 | core | Closing a returned order while paid money is still owed back (a service rule: no internal command raises it today) |
| `conflict` | 409 | core | Two writes collided and a retry gave up (a first stock count of one variant); send it again |
| `not_cancellable` | 409 | core | The order can no longer be cancelled by the customer |
| `stock_unavailable` | 409 | core | Not enough available stock; `extra.lines` lists the variants |
| `below_reserved` | 409 | core | A vendor tried to set `on_hand` below what is reserved; `extra.reserved`. (Earlier drafts: `stock_below_reserved`) |
| `stale_version` | 409 | both | `expected_version` is stale (inventory set, copies); core's stock answers carry `extra.version`. (Earlier drafts: `version_conflict`) |
| `not_serviceable` | 422 | core | Pincode outside the launch area |
| `cart_empty` | 422 | core | `orderPlace` with nothing in the cart |
| `cart_changed` | 409 | core | A cart line's product was withdrawn or its variant removed; `extra.variantIds` lists them. The answer also takes them out of the cart, which cannot show them, so the next checkout goes ahead with what the bag shows (they are never dropped without being reported) |
| `catalog_updating` | 409 | core | One vendor's lines carry different commission rates because a rate change is still arriving; ask again in a moment |
| `return_not_allowed` | 422 | core | `returnRequest` for items that cannot be returned; `extra.items` maps each item id to `not_returnable` or `window_closed` |
| `payment_unavailable` | 503 | core | Online payment could not be started (Razorpay unreachable, or the switch is on but not configured). When the orders were already placed they are cancelled at once and their items are back in the bag: check out again with a **new** key (the same key, or confirming the same attempt, gives this answer again) |
| `vendor_not_approved` | 403 | core, vendor-admin | Vendor is not `approved` (a customer cannot buy from a suspended vendor) |
| `product_not_editable` | 409 | vendor-admin | Product is in review |
| `online_payments_disabled` | 409 | core | A checkout asked for `online` while the switch is off |
| `payment_pending` | 409 | core | A vendor tried to confirm an online order that is not yet paid |
| `file_too_large` | 413 | vendor-admin | Upload over the limit |
| `unsupported_media_type` | 415 | vendor-admin | Wrong file type |
| `rate_limited` | 429 | both | Too many requests |
| `idempotency_conflict` | 409 | both | Same key used with a different request body (internal API: also from another actor). `checkoutStart`: the key already made an attempt for another address, method or note; `extra.attemptId` names it |
| `attempt_closed` | 409 | core | `checkoutConfirm` on an attempt that has ended; `extra.attemptId`, `extra.status`, `extra.reason` and `extra.reasonExtra` are the stored values and are the same every time |
| `review_not_allowed` | 409 | core | `reviewSubmit` for an item whose order has not been delivered. An item returned or refunded after delivery can be reviewed. A missing order item and someone else's both answer `not_found` |
| `photo_not_found` | 422 | core | `reviewSubmit`: a photo key was not handed to this person by `reviewPhotoUploadUrl`, its file is not in R2 with the size and type the link was signed for, or it is in another review or marked for deletion |
| `photo_upload_unavailable` | 503 | core | `reviewPhotoUploadUrl`, or `reviewSubmit` with photo keys, while R2 is switched off (`USE_R2`) or does not answer. A review without photos still works |
| `persisted_query_required` | 200 (GraphQL error) | core | `/graphql` in production: the request sent query text, or neither text nor an id. In any mode: query text sent together with an id. Send only the id of a document built into the app (section 3) |
| `persisted_query_not_found` | 200 (GraphQL error) | core | `/graphql`: the id is not on Core's allow-list, or `extensions.persistedQuery` is malformed. The app was released before its documents reached Core: a Core deploy fixes it, retrying does not |
| `payload_too_large` | 413 | core | Internal API: a body over 2,621,440 bytes. `/graphql`: a body over 65,536 bytes (`GRAPHQL_MAX_BODY_BYTES`), answered with a GraphQL error body |
| `service_unavailable` | 503 | vendor-admin, core | Vendor-admin could not reach core within the sender's timeout for a command (the command may or may not have been done: section 8.5), or core cannot check sign-in keys or the revocation marker for a sensitive call (safe to retry, and the app must not sign the person out), or, on the internal API, core cannot reach the store that remembers nonces (nothing was done: retry with a new nonce; no `Retry-After`) |

The internal API (`/internal/v1`) already gives every code the status in this table (`shazlo-server/shazlo/api/internal/errors.py`, tested against `contracts/README.md`); a code that table does not list answers 400 there and is a gap to fix. The public REST API on core still turns every expected error into HTTP 400, and should map `extra.code` to the statuses above `[Target change]`.

## 3. App API (GraphQL, core) `[Target]`

Rules: production accepts **persisted queries** only (below); query depth limit 10 and alias limit 15 (`MAX_QUERY_DEPTH` and `MAX_ALIASES` in `shazlo/api/schema.py`), and before those, at most 1,000 selections with every fragment filled in (`MAX_SELECTIONS` in `shazlo/api/validation.py`; the app's largest query has about 60); the IDE and introspection are off outside development; every mutation that changes money or stock accepts an idempotency key.

**Persisted queries (B8, ADR 0011).** The app sends an operation by id, the way Apollo Client's `PersistedQueryLink` does: a POST of `application/json` with `extensions.persistedQuery = {"version": 1, "sha256Hash": "sha256:<64 lower-case hex>"}` and no `query`. The id is the sha256 of the document's text, the key GraphQL codegen's client preset writes into the app's `persisted-documents.json`. Other keys in `extensions` (Apollo adds `clientLibrary`) are ignored, and a top-level `documentId` is not read. Core runs the stored text with the request's `variables` and `operationName`, under the same depth, alias and introspection rules as any query.

| Request | Production (`GRAPHQL_PERSISTED_QUERIES_ONLY`) | Development and tests |
| --- | --- | --- |
| A listed id, no `query` | runs the stored document | the same |
| An unknown or malformed id | `persisted_query_not_found` | the same |
| Query text together with an id | `persisted_query_required` | the same |
| Query text only | `persisted_query_required`, never parsed | runs, as before |
| Neither | `persisted_query_required` | `400` text/plain "No GraphQL query found in the request" |
| Any query by GET | text: `persisted_query_required`; an id: `400` text/plain "queries are not allowed when using GET", or `404` when `Accept` includes `text/html` or `*/*` (a GET with no `query` is a request for the IDE) | `400` text/plain "queries are not allowed when using GET"; for an id with `Accept` including `text/html` or `*/*`, the GraphiQL page |
| A body over 65,536 bytes | `413 payload_too_large` | the same |
| A body that is not a JSON object | `400` text/plain, before anything runs: "The request body must be a JSON object" for a scalar, "Unable to parse request body as JSON" for JSON nested too deeply to parse (or not JSON at all), "Batching is not enabled" for a list | the same |

Refusals are GraphQL errors with HTTP 200 and no data, like every other Core error; neither code nor message is one that makes Apollo resend the query text. Each refusal is counted in the metric `graphql.refused` by `code` and logged as `graphql request refused` with the code, the operation name (cut to 100 characters) and the id when it is well formed, never the query text or the variables. GraphiQL (development only) sends its operations by POST and is unaffected by GET being off. Caddy caps `/graphql` bodies at 1 MiB, looser than Core on purpose, so the 413 clients see is Core's.

The allow-list is the JSON files in `shazlo-server/shazlo/api/persisted_documents/`, each an object of id to text: `core.json` holds Core's own documents (the deployment smoke test's), `forced-update.json` holds the one the app sends at launch to learn whether it is too old (permanent and never changed), and each app release that changes any document adds a verbatim copy of its manifest as `app-<version>-<label>.json`, the label being `build<versionCode>` or `update-<git short sha>` (the version alone is not enough: it stays the same across over-the-air updates). A file that is not an object of strings, or an id that is not the sha256 of its text, stops Core: its URLs cannot be loaded, so `manage.py check`, the tests and CI fail, and a running server answers every request with an error. CI also validates every document against the current schema and production's limits, so a schema change that would break a shipped app fails before it is deployed. **Release order:** copy the manifest in a document-only Core change, merge, deploy Core and wait until it is healthy, and only then submit the build or publish the update. Never roll Core back past a document release a live app depends on. The list only grows: a release's file is removed only when `minAppVersion` excludes that version and a schema removal forces it; its forced-update document is already in `forced-update.json`, which stays.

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
enum UserGender { WOMEN MEN OTHER UNSPECIFIED }   # the app shows OTHER as "Non-binary", UNSPECIFIED as "Prefer not to say"
type Me { id: UUID!  role: Role!  email: String  phone: String  firstName: String!  gender: UserGender! }   # gender picks the collection shown first; rewards arrive with their phase

type PublicConfig { signInMethods: [SignInMethod!]!  termsVersion: String!  privacyVersion: String!
                    minAppVersion: String!  webBaseUrl: String!
                    paymentMethods: [PaymentMethod!]!  onlinePaymentsEnabled: Boolean! }   # the versions completeSignUp accepts (settings LEGAL_TERMS_VERSION, LEGAL_PRIVACY_VERSION, MIN_APP_VERSION); webBaseUrl is PUBLIC_WEB_BASE_URL, the website share links open
# paymentMethods: the methods checkout accepts right now, so the review screen offers no other: COD and UPI_ON_DELIVERY always, ONLINE only when ONLINE_PAYMENTS_ENABLED is on and Razorpay is configured (the same rule checkout applies; a test keeps the two equal). onlinePaymentsEnabled is true exactly when ONLINE is listed: switched on with a key missing, it is false, since checkout then refuses online payment (payment_unavailable). No sign-in needed. Built in the api layer (shazlo/api/public_config_graphql.py), which can read both auth and orders

type Vendor { id: UUID!  name: String! }  # slug and logoUrl come when the catalog copy stores them
type ProductImage { url: String!  angle: String!  position: Int! }
type Variant { id: UUID!  size: String  color: String  pricePaise: Int!  mrpPaise: Int!
               inStock: Boolean }  # false when sold out or never counted; null for a scraped item (stock is on the brand's site); one query per response
type SizeChart { sizeGroup: String!  unit: String!  columns: [String!]!  rows: [SizeChartRow!]!  photoUrl: String }   # Product.sizeChart; SizeChartRow { size: String!  values: [Float] }
type Product { id: UUID!  title: String!  description: String  vendor: Vendor  fabric: String
               gender: String!  images: [ProductImage!]!  variants: [Variant!]!
               minPricePaise: Int!  brandName: String  returnable: Boolean!  returnWindowDays: Int
               buyable: Boolean!  externalUrl: String  shareUrl: String!
               rating: Rating }   # rating: null until 3 approved reviews (B23, catalog/ratings.py); one query per response
type Rating { average: Float!  count: Int! }   # the average of the approved reviews, one decimal rounded half up
enum ReviewStatus { PENDING APPROVED REJECTED }
type Review { id: UUID!  orderItemId: UUID!  productId: UUID!  rating: Int!  body: String!  status: ReviewStatus!  createdAt: DateTime!  updatedAt: DateTime!  photoUrls: [String!]! }   # the author's own view, any status
type PublishedReview { id: UUID!  rating: Int!  body: String!  authorFirstName: String  approvedAt: DateTime!  cursor: String!  photoUrls: [String!]! }   # an approved review as anyone sees it; authorFirstName is null once the author deleted their account
type PhotoUpload { objectKey: String!  uploadUrl: String!  headers: [HttpHeader!]!  expiresAt: DateTime! }   # HttpHeader { name: String!  value: String! }
# Review photos (B23 checkpoint 2) live in a PRIVATE R2 bucket. photoUrls are signed GET links valid for an hour (empty while R2 is switched off). The app asks reviewPhotoUploadUrl, PUTs the file to uploadUrl with exactly those headers (type and size are signed in, and so is `If-None-Match: *`, so a file is written once and cannot be swapped after a moderator has seen it; a 412 answer to a repeat means the first upload arrived), then sends objectKey in reviewSubmit's photoKeys. The app must re-encode each photo first, which drops its location data: Core does not open the files. An hourly sweep deletes uploads no review holds after a day, photos of rejected reviews 30 days after the decision, and every photo of an author who deleted their account. Not yet run against a real bucket
# shareUrl (B30): {webBaseUrl}/p/{slug}--{id}. The slug is the title in plain ASCII (accents dropped, other scripts
# give "product"); it never contains "--", so the website takes the id from after the last "--" and calls the
# product preview below. A closet invite link is {webBaseUrl}/c/{token}, built by the app from closetInvite's token.

type FeedBatch { slateId: UUID!  products: [Product!]!  category: String  explanation: String }

type Closet { id: UUID!  name: String!  members: [ClosetMember!]!  items: [Product!]!
               entries: [ClosetEntry!]!  itemCount: Int! }   # entries: the same items, with who added each
type ClosetMember { id: UUID!  firstName: String!  role: ClosetRole! }   # OWNER | EDITOR | VIEWER; no phone, email or address of other members
type ClosetEntry { product: Product!  addedBy: ClosetPerson  addedAt: DateTime! }   # addedBy null once that person deleted their account
type ClosetPerson { id: UUID!  firstName: String! }
enum ClosetInviteRole { EDITOR VIEWER }
type ClosetInvitePreview { closetName: String!  itemCount: Int!  previews: [String!]!  inviterFirstName: String
                           memberCount: Int!  role: ClosetInviteRole! }   # what an invite link shows before joining

type CartLine { id: UUID!  variant: Variant!  product: Product!  quantity: Int! }
type Cart { lines: [CartLine!]!  subtotalPaise: Int! }

type Address { id: UUID!  recipientName: String!  phone: String!  line1: String!  line2: String
               landmark: String  city: String!  state: String!  pincode: String!  isDefault: Boolean!
               label: AddressLabel! }   # the tag on the address card
enum AddressLabel { HOME WORK OTHER }   # a new address is OTHER unless one is chosen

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
                  categories: [String!]  vendorIds: [UUID!]  source: String
                  minDiscountPercent: Int  colors: [ColorFamily!]  cities: [String!]  brands: [String!] }   # closetId arrives with closets (Phase 4)
enum ColorFamily { BLACK WHITE BLUE BEIGE GREY GREEN PINK MULTICOLOUR }   # the design's list; vendors' free-text colours map onto it (catalog/derive.py)
type FilterOptions { priceRange: PriceRange  categories: [CategoryOption!]!  colors: [ColorFamily!]!
                     materials: [MaterialOption!]!  stores: [StoreOption!]!  cities: [String!]! }   # only values some product in the feed has
input SwipeInput { productId: UUID!  action: SwipeAction!  dwellMs: Int  slateId: UUID
                   position: Int  clientEventId: UUID! }
input CompleteSignUpInput { termsVersion: String!  privacyVersion: String!  firstName: String = ""
                            birthYear: Int  gender: UserGender = UNSPECIFIED }   # birthYear is optional in the schema (backward compatible) but required by the service
# phone and email are never sent: core takes them from the verified Firebase token
input AddressInput { id: UUID  recipientName: String!  phone: String!  line1: String!
                     line2: String  landmark: String  city: String!  state: String!
                     pincode: String!  isDefault: Boolean  label: AddressLabel }   # isDefault and label: leave out to keep the current value
input OrderPlaceInput { addressId: UUID!  paymentMethod: PaymentMethod!  note: String }
input CheckoutStartInput { addressId: UUID!  paymentMethod: PaymentMethod!  note: String }

# Checkout attempts (B21, ADR 0006 in the app's docs): the app checks out with these, never orderPlace.
enum CheckoutAttemptStatus { OPEN COMMITTED REJECTED CANCELLED EXPIRED }
enum CheckoutAttemptReason { SUPERSEDED CANCELLED_BY_CUSTOMER EXPIRED CART_CHANGED PRICE_CHANGED
                             STOCK_UNAVAILABLE NOT_SERVICEABLE VENDOR_NOT_APPROVED PAYMENT_UNAVAILABLE }
type CheckoutAttempt { id: UUID!  status: CheckoutAttemptStatus!  reason: CheckoutAttemptReason  reasonExtra: JSON
                       expiresAt: DateTime!  paymentMethod: PaymentMethod!  lines: [CheckoutLine!]!  groups: [CheckoutGroup!]!
                       totalPaise: Int!  deliveryAddress: CheckoutAddress!  note: String  orders: [Order!]! }   # the stored quote; orders only when COMMITTED
type CheckoutLine { productId: UUID!  variantId: UUID!  title: String!  size: String  color: String  imageUrl: String
                    quantity: Int!  unitPricePaise: Int!  lineTotalPaise: Int! }
type CheckoutGroup { vendor: Vendor!  subtotalPaise: Int!  deliveryFeePaise: Int!  totalPaise: Int! }   # one per vendor: each becomes one order
type CheckoutAddress { recipientName: String!  phone: String!  line1: String!  line2: String!  landmark: String!
                       city: String!  state: String!  pincode: String! }   # the address as it was at start
type CheckoutConfirmPayload { attempt: CheckoutAttempt!  payment: PaymentIntent }   # payment only for ONLINE

type Query {
  me: Me!
  publicConfig: PublicConfig!
  feed(input: FeedInput!): FeedBatch!
feedFilterOptions(gender: ProductGender): FilterOptions!
stores(gender: ProductGender, search: String = ""): [StoreCard!]!   # the Stores screen: local stores and big labels, by name
# type StoreCard { kind: StoreKind!  vendorId: UUID  brand: String  name: String!  city: String  logoUrl: String  genders: [ProductGender!]!  previewImages: [String!]! }   # StoreKind: LOCAL | LABEL   # the filter screen's choices for the Woman or Man collection
likedProducts(cursor: String, limit: Int): [LikedProduct!]!   # the Liked tab; 20 a page, 50 at most
# type LikedProduct { product: Product!  likedAt: DateTime!  cursor: String! }
  product(id: UUID!): Product
  productReviews(productId: UUID!, cursor: String, limit: Int): [PublishedReview!]!   # approved only, most recently approved first; 20 a page, 50 at most; guests may read
  myReview(orderItemId: UUID!): Review   # customers: your review of that item in any status, or null
  vendors(cursor: String, limit: Int): [Vendor!]!
  closets: [Closet!]!
  closet(id: UUID!): Closet
  closetInvitePreview(token: String!): ClosetInvitePreview   # no sign-in; null for a dead or unknown token
  cart: Cart!
  addresses: [Address!]!
  serviceability(pincode: String!): Boolean!
  orders(cursor: String, limit: Int): [Order!]!
  order(id: UUID!): Order
  checkoutAttempt(id: UUID!): CheckoutAttempt                       # null if missing or not yours
  checkoutAttemptByKey(idempotencyKey: String!): CheckoutAttempt    # the attempt a checkoutStart with this key made
  serverVersion: String!
}

type Mutation {
  startSession: Me!                                  # creates the guest the first time; safe to repeat
  completeSignUp(input: CompleteSignUpInput!): Me!   # the guest becomes a customer (needs Google, or an email and password with a VERIFIED email, or phone if enabled; sign-in within the last 5 minutes)
  accountDelete: Boolean!

  swipeRecord(input: SwipeInput!): Boolean!
  swipeRecordBatch(inputs: [SwipeInput!]!): Boolean!   # kept for older clients; the app uses swipeEventsRecord
swipeEventsRecord(inputs: [SwipeInput!]!): SwipeBatchResult!   # up to 50; one result per input, in order
likeRemove(productId: UUID!): Boolean!   # the cross on a liked item; safe to repeat
feedRestart: Boolean!   # "Start swiping again" on "You have seen it all"; then call feed again
  reviewSubmit(orderItemId: UUID!, rating: Int!, body: String! = "", photoKeys: [String!] = null): Review!   # photoKeys: up to 5 from reviewPhotoUploadUrl, in order; null keeps the photos, [] removes them, a change is an edit. customers: 1 to 5 stars and up to 1,000 characters (optional) for an item they received; sending it again edits it (an edit waits for approval again; the same rating and text change nothing); shown and counted once an admin approves it in the Django admin. docs/b23-reviews-plan.md
  reviewPhotoUploadUrl(contentType: String!, sizeBytes: Int!): PhotoUpload!   # customers: one review photo, JPEG, PNG or WebP, at most 5 MB; the link is valid 10 minutes
# type SwipeBatchResult { results: [SwipeEventResult!]! }
# type SwipeEventResult { clientEventId: UUID!  status: SwipeEventStatus!  code: String  field: String }
# enum SwipeEventStatus { RECORDED DUPLICATE SKIPPED INVALID }

  closetCreate(name: String!): Closet!
  closetAddItem(closetIds: [UUID!]!, productId: UUID!): [Closet!]!
  closetRemoveItem(closetId: UUID!, productId: UUID!): Closet!
  closetInvite(closetId: UUID!, role: ClosetInviteRole = EDITOR): String!   # a share token, shown once (only its hash is stored)
  closetInviteRevoke(closetId: UUID!): Boolean!      # owner only; kills every active invite of the closet
  closetJoin(token: String!): Closet!
  closetLeave(closetId: UUID!): Boolean!
  closetRename(closetId: UUID!, name: String!): Closet!   # owner and editors
  closetDelete(closetId: UUID!): Boolean!           # owner only; deletes it for every member
  closetAddToCart(closetId: UUID!, productIds: [UUID!]!): Cart!

  cartAdd(variantId: UUID!, quantity: Int!): Cart!
  cartSetQuantity(lineId: UUID!, quantity: Int!): Cart!
  cartRemove(lineId: UUID!): Cart!

  addressSave(input: AddressInput!): Address!
  addressDelete(id: UUID!): Boolean!

  orderPlace(input: OrderPlaceInput!, idempotencyKey: String!): OrderPlacePayload!   # one core transaction
  checkoutStart(input: CheckoutStartInput!, idempotencyKey: String!): CheckoutAttempt!   # quotes; places nothing, holds no stock
  checkoutConfirm(attemptId: UUID!): CheckoutConfirmPayload!   # places exactly the quote, or attempt_closed
  checkoutCancel(attemptId: UUID!): CheckoutAttempt!           # the fence: returns the attempt as it ended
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
| Feed | `feed`, `swipeEventsRecord` (the app's swipe queue); `swipeRecord` and `swipeRecordBatch` remain for older clients |
| Liked tab | `likedProducts`, `likeRemove` |
| You have seen it all | `feedRestart`, then `feed` |
| Product details and share | `product` (with `rating`), `productReviews` |
| Rate an item you received | `myReview`, `reviewPhotoUploadUrl` (one per photo, then the upload to R2), `reviewSubmit` |
| Filters and brand explore | `feed` with `FeedInput`, `vendors` |
| Closets tab and closet page | `closets`, `closet`, `closetCreate`, `closetAddItem`, `closetRemoveItem`, `closetInvite`, `closetInvitePreview`, `closetJoin`, `closetLeave`, `closetRename`, `closetDelete`, `closetAddToCart` |
| Cart | `cart`, `cartAdd`, `cartSetQuantity`, `cartRemove` |
| Checkout | `addresses`, `addressSave`, `addressDelete`, `serviceability`, `publicConfig` (which payment methods to offer), `orderPlace` |
| Orders | `orders`, `order`, `orderCancel`, `returnRequest` |
| Account | `startSession`, `completeSignUp`, `accountDelete`, `me`, `deviceRegister`, `deviceUnregister` (sign-in, sign-out and token refresh happen in Firebase on the phone) |

### 3.3 Behaviour that must hold

- **Scraped products** (other shops' items) are shown only where `SHOW_SCRAPED_PRODUCTS` is on: local development, and staging if it sets it. In production no feed, store list, filter option, product link, Liked list or closet holds one, and swiping or saving one answers as for a product that is gone. What follows about scraped items and big labels applies only with the setting on.
- `feed` returns **10 products**: 7 from the user's strongest category, 3 from others; unseen, approved, with an embedding (`feed_eligible`), and for a vendor's item at least one size it still offers in stock (`catalog_variant_stock`; a scraped item is never sold here, so stock does not apply) (`02`, flow C2). A product page still opens for a sold-out item, with every size's `inStock` false. `explanation` is a short human-readable reason.
- `swipeRecord` is idempotent on `clientEventId`; it never returns user vectors.
- `swipeEventsRecord` answers for every swipe, in input order, each recorded in its own transaction: `RECORDED` (stored now), `DUPLICATE` (this person already has this `clientEventId`; reported only for that, any other database failure is an error), `SKIPPED` (the product is gone or hidden: processed but **not** stored, so the app must not show it as liked), `INVALID` (this swipe alone was refused: `code` `validation_error`, `field` `dwellMs` or `position`). More than 50 is `batch_too_large`; every swipe is charged to the swipe rate limit before anything is written. After an error for the whole request the app resends the batch unchanged; what was already kept comes back `DUPLICATE`.
- `likedProducts` lists products whose **latest** action by the person is a like, most recently liked first, paged by the like's own id (a like made while paging never shifts the next page). Only Core's recorded likes count, so a swipe still in the app's queue is not listed yet. Hidden products and blocked vendors' products are left out; sold-out ones stay. Guests have a list too.
- `likeRemove` records an `unlike` after the like (swipe history is append-only) and changes nothing if the latest action is not a like. It does not move taste: taking something off a list is not disliking it. `unlike` is not a `SwipeAction` the app can send.
- The feed's filters (all optional, all must match; several values in one mean "any of these"): `minDiscountPercent` 1 to 99 (some size at least that far below its MRP, rounded down); `colors` (some size in one of these families: a vendor's free-text colour belongs to the families its words name, and a colour outside the design's eight, such as maroon, matches none); `cities` (up to 20; the store's city from its published brand profile, ignoring case; a scraped item has no city and is left out). The other lists are capped too: `fabric` and `categories` up to 20 values of at most 80 characters (the columns' size), `vendorIds` up to 20, `colors` up to 8. Out of range is `validation_error` naming the field. `feedFilterOptions` lists only what the feed holds for the collection (unisex products count for both): price range, categories with counts, colour families, materials (fabrics, grouped ignoring case, top 50), stores with a published profile, and their cities. Not cached: a few grouped queries over the feed's indexed set.
- `stores` lists every store with something to swipe in the collection: local stores (a vendor with a published brand profile: name, city, logo) and big labels (scraped items of one brand, grouped ignoring case), with the collections they have something in (unisex counts for both) and the two newest photos the feed shows. `search` (at most 80 characters) matches part of the name. The feed's Stores filter takes local stores as `vendorIds` and labels as `brands` (at most 20, ignoring case); picking both kinds shows either.
- `Product.sizeChart` is the brand's size guide for the product's size group: columns are that group's measurements (centimetres), rows are in size order (XS to 3XL, One size, then waist sizes), a blank measurement is null. Null when the product names no size group, its brand has no chart for it, or it is a scraped item. Every product in one response is looked up in a single query. The charts arrive with the brand profile (contracts/publishing/README.md section 3.3, proposed by core).
- `feedRestart` lets products the person already swiped on come back to the feed: it remembers their latest swipe id (`user_profiles.feed_restart_after_swipe_id`), and only swipes after it keep a product out. Swiping again hides a product again; a second restart brings back what was swiped in between. Taste and the Liked list are untouched. Before any swipe it changes nothing. Counted against the feed rate limit.
- `startSession` is the only operation that creates users. It is idempotent and safe when two calls arrive together.
- `completeSignUp` works only for the signed-in guest, only after a Google sign-in, or an email and password sign-in whose email is verified (or phone, if enabled), made in the last 5 minutes, takes the phone and email only from the verified token, and records the terms and privacy consent. The versions must be the current ones from `publicConfig` (`consent_outdated` otherwise). It needs a plausible birth year (1900 to this year, `validation_error` on `birthYear` otherwise) and refuses anyone who may be under 13 this year (`age_below_minimum`). It saves the gender (default `UNSPECIFIED`) and birth year on the profile; `accountDelete` clears both.
- `accountDelete` needs a sign-in made in the last 5 minutes. The old token stops working at once, and the Firebase user is removed afterwards. A checkout let in just before the deletion (`orderPlace`, `checkoutStart`, `checkoutConfirm`, `checkoutCancel`) waits for it, then finds the account gone when it locks the person's row and is refused with `unauthenticated` (reason `account_deleted`), placing nothing.
- A missing, expired or bad token never breaks a public operation; it is only judged when a protected field uses it. `unauthenticated` carries a `reason` the app acts on: `expired` means refresh the Firebase token and retry once, anything else means sign in again.
- `closetJoin` takes a share token (a revocable invite), not a closet id.
- **Closets (built in Phase 4).** All closet operations need a signed-in customer (`signup_required` for guests). A closet that is missing and one you are not a member of both answer `not_found`. An invite lasts 14 days and up to 20 uses (a person who is already a member does not use one); `closetInviteRevoke` is owner only (`not_owner` otherwise). `closetLeave` is safe to repeat; the owner leaving passes ownership to the longest-standing editor (never a viewer: with only viewers left the closet has no owner, its links are revoked, since nobody is left who could, and it stays read-only), and the last member leaving deletes the closet. `closetRename` takes the same name rules as `closetCreate` (1 to 80 characters, trimmed); the owner and editors may, a viewer gets `closet_read_only`. `closetDelete` is owner only (`not_owner` for an editor or viewer) and deletes the closet for every member, with its items and invite links; deleting one that is already gone, or that you are not in, does nothing, as `closetLeave` does, so a retry after a lost answer succeeds. A link opened while its closet is being deleted answers `not_found`. Limits: 50 closets per person (`closet_limit`), 500 items (`closet_full`), 20 members (`closet_full`), 10 active invites (`too_many_invites`). `closetAddItem` adds to several closets or none. Members who deleted their account are not listed or counted. When the owner's account is deleted (by them, or by staff in the admin), the closet is passed on as if they had left, by a sweep every five minutes (`settle-closet-ownership`), and their invite links stop working at once, before the sweep; a link made by an editor who deleted their account keeps working, since the owner can still revoke it. A product that was withdrawn, or whose vendor may not sell right now, is not shown or counted in closets and invite previews; it is back once it may be sold again.
- **Viewers (B29).** `closetInvite(role: VIEWER)` makes a view-only link (the default stays `EDITOR`). The owner and editors may make either kind; a viewer may not invite. A viewer sees the closet, may `closetAddToCart` from it and may leave, but `closetAddItem`, `closetRemoveItem` and `closetInvite` answer `closet_read_only` (a viewer already knows the closet exists, so this is not hidden behind `not_found`). `closetAddItem` to several closets fails whole if any is view-only. A viewer who opens an edit link becomes an editor (using one of its places); an editor who opens a view link stays an editor. `closetInvitePreview` needs no sign-in and shows the closet's name, item count, up to four images, the inviter's first name (null once they deleted their account), the member count and the role joining gives; it shares a limit of 60 a minute per address with the REST preview below.
- **Cart (built in Phase 4).** Quantity is 1 to 20 per line (`quantity_limit` when adding would pass 20) and at most 50 lines (`cart_full`; a withdrawn line, which the cart does not show, does not count). The subtotal is always computed on the server from current catalog prices; nothing is stored on the line. Every cart write locks the person's cart, so two taps arriving together both count. `cartRemove` of a line that is already gone succeeds. Scraped products cannot be bought here (`not_buyable`). Lines whose product was hidden or whose variant was removed are left out of the cart; the next checkout reports them once (`cart_changed`) and removes them.
- `closetAddToCart` adds one of each product, leaves lines already in the cart alone, and is all or nothing: if any product has several sizes or is not buyable it fails with `cannot_add_to_cart` and `extensions.extra` lists `needsVariant`, `notBuyable` and `vendorNotApproved` (the vendor is suspended or otherwise not approved) product ids, so the app can ask for a size. Taste signal is not trained from closet activity; the app sends a `save` swipe once.
- Error code added with viewers (B29): `closet_read_only`.
- Error codes added in Phase 4: `closet_limit`, `closet_full`, `too_many_invites`, `not_owner`, `quantity_limit`, `cart_full`, `not_buyable`, `cannot_add_to_cart`, `signup_required`, `rate_limited` (closet writes 60 per minute, joins 10 per minute, cart writes 120 per minute).
- **`orderPlace` is one core transaction:** it checks the signed-in user, address, pincode and cart; reads prices and the vendor's commission rate from the catalog copy and stores the catalog versions used; locks the variant `inventory` rows in ascending id order and reserves stock; creates one order per vendor with items, reservations, status events and outbox rows; for `ONLINE` it also creates the Razorpay order and returns the `payment` payload; then clears the cart and records an `order` swipe. It returns `stock_unavailable` for any variant that is short, and `online_payments_disabled` when the switch is off. **It never calls the vendor-admin service**, so checkout works while that service is down.
- **Orders (built in Phase 5).** `orderPlace(input, idempotencyKey)` is one transaction. It locks the person's row (one checkout at a time; an account deleted or deactivated since the request was let in is refused there with `unauthenticated`, reason `account_deleted`, the answer the next request gets); returns the orders of an earlier checkout that used the same key (the first request wins even if the cart or address differ now, and no `idempotency_conflict` is raised); checks the address is theirs and serviceable; reads the cart and the catalog prices as they are now; locks the stock rows in ascending variant id order and checks every line; then creates one order per vendor (items with the title, size, price and return policy as they were, a status history, stock reservations, an `order.placed` outbox fact), empties the cart, and after the commit records an `order` swipe (which never fails the order). `stock_unavailable` lists every short line with `wanted` and `available`; nothing is reserved unless all lines can be served. Order numbers are `SHZ-<year>-<six digits>`. `orders(cursor, limit)` is newest first, 20 by default, at most 50 (`validation_error` otherwise); `order(id)` is null for another person's order. The delivery fee is `ORDER_DELIVERY_FEE_PAISE` per order (default 0), commission is taken once on the goods subtotal, and the vendor's net is the subtotal minus commission.
- **Checkout attempts (B21).** The app checks out in two steps so that only the bag the person reviewed can become orders. `checkoutStart(input, idempotencyKey)` locks the person's row; a key already used returns its attempt (whatever its status, for as long as it is kept: see below) if the address, method and note are the same, and `idempotency_conflict` with `extra.attemptId` if not. Otherwise it checks the method, the address (theirs and serviceable) and the cart, prices it exactly as `orderPlace` does, cancels the person's open attempt (reason `superseded`) and stores the quote for 30 minutes. It places nothing and holds no stock; a start that fails stores nothing and leaves the open attempt alone. `checkoutConfirm(attemptId)` locks the person, then the attempt: a committed attempt returns its orders again (and the same payment for `ONLINE`); any other ended attempt raises `attempt_closed`; an open one past its time becomes `expired` and raises it. An open attempt locks the cart and compares it with the quote: other lines or quantities are `cart_changed`, any other unit price, subtotal, delivery fee or total is `price_changed`, and the vendor, the area, the payment method and the stock are checked as `orderPlace` does. The first failure is stored on the attempt (status `rejected`, its reason, and the error's details in `reasonExtra`) before `attempt_closed` is returned, so a later confirm can never revive it. Otherwise the orders are created from the quote, with the address as it was at start and the attempt id as their idempotency key, and the cart is emptied. `checkoutCancel(attemptId)` is the fence: an open attempt becomes `cancelled` (reason `cancelled_by_customer`), and an ended one is returned as it is, with its orders if committed. Another person's attempt is `not_found` (null from the lookups). A sweep every five minutes marks open attempts past their time `expired`. Start, confirm and cancel lock the person's row as `orderPlace` does and refuse an account deleted meanwhile the same way; an attempt left open by that refusal is expired by the sweep. The same sweep keeps stored quotes no longer than needed. An attempt that ended without orders is deleted 30 days after it ended, and at once if the person has deleted their account. After that the lookups return null, confirm and cancel return `not_found`, and its key counts as unused. A deleted account's other attempts keep their quote with the address's values and the note blanked: the committed ones stay with their orders, and an open one stays until it expires and is deleted. Account deletion cannot do this itself, since it sits below orders, so the next sweep does it, normally within five minutes (each run deletes, and blanks, at most 500). The orders' own copy of the address is not yet blanked (Phase 6, `customer.deleted`).
- **Order changes.** The customer cancels with `orderCancel` while the order is `placed` or `confirmed`; later it answers `not_cancellable` with `from` and `to`; cancelling again returns the cancelled order. The vendor and admin actions are services that phase 6 will expose: `order_confirm` (an online order must be paid first: `payment_pending`), `order_ship` (courier and tracking; takes the stock off the shelf), `order_deliver`, `order_cancel_by` (a reason is required). Every change goes through one function that locks the order, checks who may move it where (`shazlo/orders/states.py`), bumps `version`, and writes the history row and the outbox fact in the same transaction. A move to the status the order already has changes nothing.
- **Returns.** `returnRequest(orderId, itemIds, reason)` covers whole lines of a delivered order, only for items whose product allowed returns, inside the window the item had when it was bought, counted from delivery. One open return per order. The vendor approves (the units go back on the shelf and the order becomes `returned`) or declines with a reason (the order goes back to `delivered`, and the customer may ask again).
- **Money.** Cash and UPI on delivery are marked collected by an admin after delivery, for exactly the order total. A refund can never be more than what was paid minus refunds already pending or done. Cancelling an order that was paid creates the full refund. An approved return ends as `refunded` once at least the value of the returned goods has been refunded (a smaller goodwill refund does not close it); the command `close-return` closes a returned order that has nothing to refund, and refuses with `refund_due` while paid money is still owed. The payment status only moves forward (pending to paid or failed, paid to refunded).
- **Online payment (Razorpay), off by default** (`ONLINE_PAYMENTS_ENABLED`; also `USE_RAZORPAY` and the three keys, and the server refuses to start with the switch on and a key missing). `orderPlace` with `ONLINE` returns `payment { provider razorpayOrderId amountPaise keyId }`: one Razorpay order for the whole checkout, with a pending payment per vendor order. `POST /api/v1/webhooks/razorpay` checks the signature of the raw body (HMAC-SHA256 with the webhook secret), stores each event by its id so a replay does nothing, and handles `payment.captured` (marks every order of the checkout paid; an amount that is not the sum asked is not accepted; a capture for an order already cancelled is refunded in full and logged as an error), `payment.failed` and `refund.processed`. Only the webhook marks an order paid. Starting a payment is serialised per person; a failed attempt can be retried on the same Razorpay order. If one order of a checkout is cancelled before it was paid, sending the checkout again (`orderPlace` with the same key, or `checkoutConfirm`) returns a new payment for the rest; Razorpay is asked first whether the old one was paid after all. The old one cannot be withdrawn, so money that arrives on both is kept once: the second payment is refunded in full, without an event to vendor-admin. Online refunds are claimed and sent once (Razorpay is asked whether it already holds a refund with our id), and a sweep every ten minutes sends any that never left; a captured amount that does not match is not accepted and is reported by an hourly job. The Razorpay calls are written from its public documentation and have not been run against a Razorpay account.
- **Timers** (Celery beat): one reminder to the vendor after 12 hours unconfirmed; automatic cancel after 48 hours; an unpaid online order is cancelled after 15 minutes, after asking Razorpay whether it was paid after all (if Razorpay cannot be asked the order is left alone); an hourly safety sweep for stock still held by a cancelled order. Settings: `ORDER_CONFIRM_REMINDER_HOURS`, `ORDER_AUTO_CANCEL_HOURS`, `ONLINE_PAYMENT_TIMEOUT_MINUTES`.
- **Push notifications** (Firebase Cloud Messaging, `USE_FCM`, off by default: messages are only logged): placed, confirmed, shipped, delivered, cancelled, return requested, approved or declined, online payment received, refund sent. They hold the order number and the shop's name only, are sent after the commit, one task per phone, and a push failure never affects an order. The FCM call is written from its public documentation and has not been run against a Firebase project.
- **Error codes added in Phase 5:** `cart_empty`, `cart_changed`, `catalog_updating`, `return_not_allowed`, `payment_unavailable`, `not_cancellable`, `invalid_transition` (with `from` and `to`), `payment_pending`, `online_payments_disabled`, `stock_unavailable`, `not_serviceable`. Service-level codes for phase 6 to map: `stale_version` and `below_reserved` (stock count; this document's `version_conflict` and `stock_below_reserved`), `amount_mismatch`, `not_delivered`, `online_payment`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `invalid_payment_state`, `already_decided`, `refund_due`. Rate limits: `orderPlace` 10 a minute, order cancel and return 30 a minute.
- **Vendor state (Phase 6).** Core keeps each vendor's status and commission rate from `vendor.status_changed` and `vendor.commission_changed` events. A vendor with no record counts as approved. A vendor that is not approved disappears from the feed and from product reads; `cartAdd`, `closetAddToCart` and `orderPlace` refuse its lines with `vendor_not_approved` (`extra.productId`, `extra.variantIds` or `extensions.extra.vendorNotApproved`; an `orderPlace` with any such line fails as a whole), and the vendor-admin `confirm` command refuses its waiting orders. Shipping, cancelling and returns still work. The code's HTTP status on the internal API is 403 (table above).

## 4. Public API (REST, no login) `[MVP]`

| Method and path | Service | Purpose | Key input | Success | Notable errors |
| --- | --- | --- | --- | --- | --- |
| `POST /api/v1/public/vendor-applications` | vendor-admin | Website vendor application (replaces the Google Form and the legacy Node service) | `brand_name`, `owner_name`, `phone`, `email`, `city`, `instagram_or_website`, `product_types[]`, `price_min_paise`, `price_max_paise`, `about`, a spam-check token | `201 {id, status: "applied"}` | `validation_error`, `rate_limited`; a duplicate application returns the existing id |
| `GET /v1/public/closet-invites/{token}` (MVP: `GET /v1/public/closets/{id}`) | core | Preview for the closet landing page | none | `{closet_name, item_count, previews[] (3 or 4 images)}` | `not_found` (also when revoked or expired); 429 with `Retry-After` over 60 a minute per address (shared with `closetInvitePreview`) |
| `GET /v1/public/products/{id}` | core | Preview for the product landing page (the id from `shareUrl`); approved items only; reads the catalog copy | none | `{title, vendor_name, price_paise, image_url}` | `not_found`; 429 with `Retry-After` over 60 a minute per address |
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
| `PUT /api/v1/vendor/variants/{variant_id}/stock`; `PATCH /api/v1/vendor/variants/stock` (bulk) | **Set stock** | `on_hand`, `expected_version` (bulk: `[{variant_id, on_hand, expected_version}]`) | Calls core `PUT /internal/v1/inventory/...`; `409 below_reserved` or `stale_version` come from core; returns `{on_hand, reserved, available, version}` |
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
| `POST /api/v1/admin/orders/{id}/close-return` | **Calls core:** close a returned order that has nothing to refund | `note` |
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

Not public. Defined as OpenAPI and JSON Schema files in `contracts/` (owned by the portal repo, pinned copy in core). The portal's publishing events (section 8.3) follow the portal's own contract, adopted by core on 2026-11-25 (ADR 0010, `contracts/publishing/`); everything else in this section is core's draft. Background in `architecture.md` section 5. `contracts/README.md` is the reading guide to those files and carries the same rules; if the two ever disagree, that is a mistake: tell core.

**Where core is.** The sender calls core over the Docker network (`http://web:8000` in `shazlo-server/deploy/docker-compose.prod.yml`). Caddy answers `404` for `/internal/*` on the public address (`shazlo-server/deploy/Caddyfile`), so these routes are not reachable from outside. Production settings redirect plain http to https (`301`) and refuse a `Host` that is not in `DJANGO_ALLOWED_HOSTS` (`400`), both before anything below is looked at. A call to `http://web:8000` therefore has to send an allowed `Host` header and `X-Forwarded-Proto: https` (neither is signed), as the web container's healthcheck in the same compose file does; without them it gets a `301` or a `400` and never reaches the API.

### 8.1 Authentication

The vendor portal's publishing events (and its reconciliation call) use the portal's own signing instead: section 8.3 and `contracts/publishing/`. Everything else, below.

A signature has to cover everything that gives a request its meaning, and a captured request must not work twice. Every internal request and every event core sends carries:

| Header | Value |
| --- | --- |
| `X-Service` | The sender: `vendor` on a call from vendor-admin to core, `core` on a call from core to vendor-admin. Core refuses a call to it that says anything else. Signed |
| `X-Timestamp` | Unix seconds, plain ASCII digits (no sign, spaces or decimals; at most 12 digits). Signed as the integer, written without leading zeros: `01731400000` is accepted and signs as `1731400000`, not as the header text |
| `X-Nonce` | A random value made up for every attempt, retries included: 16 to 64 characters from `A-Z a-z 0-9 _ -` (for example `secrets.token_urlsafe(24)`) |
| `X-Signature` | Lower-case hex `HMAC_SHA256(secret_for_that_direction, text)`, where `text` is defined below. **Which secret:** the vendor-admin service signs its calls to core with `INTERNAL_HMAC_SECRET_INBOUND` (the name on core's side, where it is the secret inbound calls are checked with) and sends `X-Service: vendor`; core signs its calls to vendor-admin with `INTERNAL_HMAC_SECRET_OUTBOUND` and sends `X-Service: core`. The two secrets differ |
| `X-Actor` (commands only) | `vendor_user:<uuid>` or `admin_user:<uuid>`. Signed exactly as sent. Core keeps the id in the order's status history (`order_status_events.actor_id`) for every command that moves an order to a new status, and in one log line per command (`internal command <name> on <id> by <vendor or admin> <user id>`). **There is no audit-log table in core** |
| `Idempotency-Key` (where section 8.2 says so) | At most 100 characters, **unique per command**: a retry of the same command reuses its key, a new command gets a new one. Signed trimmed the way Python's `str.strip()` trims it (leading and trailing white space, the no-break space included). A blank key counts as missing |
| `Content-Type` | `application/json` on `POST` and `PUT`. It is not signed and core does not check it. A command with no fields of its own still sends `{}`: an empty body is `422` |
| `X-Request-Id` | Optional trace id for following one call across both services. Core makes one when it is missing. It is **not** signed and nothing is decided by it |

**The signed text.** Ten values, encoded as UTF-8 and joined by a line feed (U+000A), in this order:

| # | Value |
| --- | --- |
| 1 | The literal `shazlo-internal-v2`, so the scheme can change later without being mistaken for this one |
| 2 | `X-Timestamp` as the integer, written without leading zeros |
| 3 | The HTTP method, upper case |
| 4 | The path, percent-encoded: `urllib.parse.quote(path, safe="/")` applied to the path as the server decoded it, so a line feed in a path can never look like a field boundary |
| 5 | The query, written out again as described under "The query" below. Empty if there is no query |
| 6 | The lower-case hex SHA-256 of the raw body (of nothing, for a request with no body) |
| 7 | `X-Service` |
| 8 | `X-Actor` exactly as sent, or empty if the header is absent |
| 9 | `Idempotency-Key` trimmed the way Python's `str.strip()` trims it, or empty if absent |
| 10 | `X-Nonce` |

The text has no line feed at the end, and an empty value leaves an empty line. A value that holds a line feed cannot be signed: Core refuses it. In Python:

```python
import hashlib, hmac
from urllib.parse import parse_qsl, quote, urlencode

def signature(secret, timestamp, method, path, query, body, service, actor, key, nonce):
    pairs = sorted(parse_qsl(query, keep_blank_values=True), key=lambda pair: pair[0])
    text = "\n".join([
        "shazlo-internal-v2", str(int(timestamp)), method.upper(), quote(path, safe="/"),
        urlencode(pairs), hashlib.sha256(body).hexdigest(), service, actor, key.strip(), nonce,
    ])
    return hmac.new(secret.encode(), text.encode(), hashlib.sha256).hexdigest()
```

**The query, in any language.** Python's `parse_qsl` and `urlencode` are shorthand for this:

1. Take the raw query as sent, without the `?`, and split it at `&`. Drop empty pieces (`a=1&&b=2` has two pairs).
2. Split each piece at its first `=` into a name and a value. A piece with no `=` has an empty value, so `flag` is signed as `flag=`.
3. Decode both: `+` becomes a space, `%XX` becomes a byte, and the bytes are read as UTF-8. (Send well-formed escapes only.)
4. Order the pairs by the **decoded** name, comparing code points. Pairs that share a name keep the order they were sent in, because for them the order is part of the meaning (a route that reads one value takes the last).
5. Write each pair as `name=value` with both parts percent-encoded the way Python's `urllib.parse.quote_plus` does it: encode the text as UTF-8; the characters `A-Z a-z 0-9 _ . - ~` stay as they are; a space becomes `+`; every other byte becomes `%XX` with upper-case hex. Join the pairs with `&`.

So `kind=order,inventory` is signed as `kind=order%2Cinventory`, and a name that is not ASCII sorts by its character, not by its `%XX` form.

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

**Worked example 2, a read.** `GET /internal/v1/versions?kind=order&cursor=eyJraW5kIjogIm9yZGVyIiwgImlkIjogIjliMmYwYzVlLTZmNDMtNGY1ZS05YTQ3LTBkNmY1ZjNiMWMyMSJ9`, same secret and timestamp, no body, no actor, no key, `X-Nonce: Zk3uV9sH1qL7dN5pXa2WcM8r`. (The `cursor` is a real one, the kind core hands out as `next_cursor`: URL-safe base64 of `{"kind": "order", "id": "9b2f0c5e-6f43-4f5e-9a47-0d6f5f3b1c21"}` without padding. A sender never makes one up.) The query is written in order of name, so the text is

```
shazlo-internal-v2
1731400000
GET
/internal/v1/versions
cursor=eyJraW5kIjogIm9yZGVyIiwgImlkIjogIjliMmYwYzVlLTZmNDMtNGY1ZS05YTQ3LTBkNmY1ZjNiMWMyMSJ9&kind=order
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
vendor


Zk3uV9sH1qL7dN5pXa2WcM8r
```

(two empty lines: no actor, no key) and the signature is `e2b2ba16f67a376cffb0f799a480fcbad7f274876d19a248695011d79bd4a366`.

**Worked example 3, a query that needs writing out again.** `GET /internal/v1/ping?kind=order,inventory&zeta=1&flag&kind=a+b&%C3%A9=%C3%A9`, same secret and timestamp, no body, actor or key, `X-Nonce: Qw8rT2yU5iO1pA4sD7fG0hJ3`. It has a repeated name (`kind`, whose two pairs keep their order), a name with no `=`, a comma, a `+` and a name that is not ASCII (`é`, which sorts after `zeta` by its character, not before it by its `%C3%A9`). `ping` ignores its query, which makes it a safe place to try yours. The signed query is `flag=&kind=order%2Cinventory&kind=a+b&zeta=1&%C3%A9=%C3%A9`, so the text is

```
shazlo-internal-v2
1731400000
GET
/internal/v1/ping
flag=&kind=order%2Cinventory&kind=a+b&zeta=1&%C3%A9=%C3%A9
e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
vendor


Qw8rT2yU5iO1pA4sD7fG0hJ3
```

and the signature is `6658f31dbdb5d6f1d1c7aa30bc1fa115b9fccd499f230a6144bd3c1f79de9f72`. All three examples are tests in `shazlo/core/tests/test_signing.py`, computed with the standard library alone, so a second implementation can check itself against them.

**What the receiver does, in this order.** It checks `X-Service` (a call to core must say `vendor`; the answer is `401` whatever else is wrong). It reads the body: a body over 2,621,440 bytes (Django's `DATA_UPLOAD_MAX_MEMORY_SIZE`) is refused `413 payload_too_large` with the error body, before the signature is looked at, so nothing is learned from it. Then the timestamp (plain digits, within 60 seconds of its own clock either way) and the shape of the nonce; then the signature, in constant time; and only then it records the nonce (Redis `SET key 1 NX EX`, kept for twice the allowed skew plus 5 seconds, 125 seconds at the default). A nonce seen before is refused, so a captured request is good once, and a forged request never uses up a nonce. Only a request that passes all of this counts against the rate limit (section 9). Every refusal of those checks is the same `401 unauthenticated` body, exactly `{"message": "Unauthenticated", "extra": {"code": "unauthenticated"}}`, so a caller learns nothing about which check failed; the reason goes to the log, never the signature or the nonce. If core cannot reach the store that remembers nonces it cannot tell a replay from a first call, so it refuses with `503 service_unavailable` and does nothing.

Two things happen before any of that, in the URL routing, and have no JSON error body: a path core does not serve (an unknown route, a trailing slash such as `/internal/v1/ping/`, another letter case, a variant id that is not a UUID in `PUT /inventory/{variant_id}`) answers a plain `404` page, and a verb a route does not serve answers a plain `405 Method not allowed`, without a signature check. A malformed order or return id in a route that does take one is a normal `422 validation_error`.

**What the sender must do.** Make a new nonce for every attempt, including a retry of the same command (a retry keeps its `Idempotency-Key`, which is what makes it safe); sign the `Idempotency-Key` trimmed the way Python's `str.strip()` trims it and `X-Actor` exactly as sent; never reuse a headers set. Send the body signed, byte for byte. After a `401` do not resend the same request (its nonce may be spent; check the clock and the secret). What to do with every other answer is in section 8.5. `X-Request-Id` can be left out.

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
| `GET /internal/v1/ping` | A signed health check: proves the secret, the clock and the route | none | `200 {"service": "core"}` |
| `POST /internal/v1/events` | Deliver an event (section 8.3) | the envelope | `200 {status}`. Errors: `unknown_event_type`, `invalid_event`, `validation_error` |
| `PUT /internal/v1/inventory/{variant_id}` | Set `on_hand` for one variant | `on_hand` (0 to 100000), `expected_version` (required: the version last seen, `0` for a variant that has no stock row yet), `vendor_id` | `200 {variant_id, on_hand, reserved, available, version}`. Errors: `below_reserved {reserved}`, `stale_version {version}`, `not_found`, `conflict` |
| `POST /internal/v1/inventory/bulk` | Set many (1 to 500 rows, a variant at most once) | `{"rows": [{variant_id, on_hand, expected_version}], "vendor_id": ...}` | `200 {"results": [...]}`, one result per row in the order sent: `{variant_id, ok: true, state}` or `{variant_id, ok: false, code, extra}`. Needs an `Idempotency-Key` |
| `POST /internal/v1/orders/{id}/confirm` | `placed` to `confirmed` | `vendor_id` (`{}` if there is nothing else to say) | `200` order state. Errors: `not_found` (also wrong vendor), `invalid_transition`, `payment_pending`, `vendor_not_approved` |
| `POST /internal/v1/orders/{id}/ship` | `confirmed` to `shipped` | `vendor_id`, `courier_name`, `tracking_ref` | `200`; commits the reservation |
| `POST /internal/v1/orders/{id}/cancel` | Vendor or admin cancel | `reason`, optional `vendor_id` | `200`; releases stock; starts a refund when money was taken |
| `POST /internal/v1/orders/{id}/deliver` | Admin: delivered | `note` | `200` |
| `POST /internal/v1/orders/{id}/payment-collected` | Admin: cash or UPI collected | `amount_paise`, `reference` | `200`; `payment_status = paid`. Needs an `Idempotency-Key` |
| `POST /internal/v1/orders/{id}/delivery` | Admin: courier details | `courier_name`, `tracking_ref` | `200` |
| `POST /internal/v1/orders/{id}/refund` | Admin refund | `amount_paise`, `reason` | `202 {refund_id, order_id, status, amount_paise}`: cash and UPI refunds are handed back by operations and come back `processed`; an online one is sent to the payment provider by a background job and comes back `pending`. Needs an `Idempotency-Key` |
| `POST /internal/v1/orders/{id}/close-return` | Admin: `returned` to `refunded` when there is nothing to refund (the cash was never recorded as collected, or everything was refunded before the return was approved) | `note` | `200`. `refund_due` while money is owed for the returned goods. The customer is told nothing |
| `POST /internal/v1/returns/{id}/decision` | Vendor decision on a return | `decision` (`approve`, `decline`), `reason` (**required** when `decision` is `decline`: without it `422`, `fields.declineReason`), `vendor_id` | `200` |
| `GET /internal/v1/versions?kind=order,inventory&cursor=` | Current versions for reconciliation | `kind`: a comma-separated list of `order` and `inventory`, or empty for both (not `both`); `cursor`: the previous `next_cursor`. There is **no** `limit`: a page is always 500 rows | `{items [{kind, id, version}], next_cursor}` |
| `POST /internal/v1/resend` | **Admin only**: ask core to re-emit order events (a vendor user gets `403 forbidden`; needs `X-Actor` with an `admin_user:<id>` such as the nightly job's service account, and an `Idempotency-Key`) | `kind` (`order`), `ids[]` (1 to 200) | `202 {queued}` |

Every command carries an `Idempotency-Key` where repeating would matter (refund, payment collected, stock bulk, resend); only successful answers are kept, for a week. The key must be unique per command, and a retry of the same command reuses it. **What a key is bound to:** one route and the id in its path (however the id is written; bulk stock and resend have no id, so for them it is the route alone), and the actor. The same key with the same body from the same `X-Actor` returns the first answer and does nothing again. The same key with another body, or from another `X-Actor`, is `409 idempotency_conflict`. The same key on another route, or on another order, is a fresh key, not a conflict. "The same body" means the same JSON meaning: key order and white space do not matter; the order of the items in a list does (the same rows in another order are another body), and so does the letter case of an id. A command that does not use a key (confirm, ship, a stock count with `PUT`, ...) accepts one anyway: it is signed like any other header and ignored.

Every command also carries `X-Actor`; a vendor user must send its `vendor_id` and is limited to that vendor's orders and stock, and an admin that names a `vendor_id` that does not own the order gets `404`. Repeating a state change on an order that is already in that state returns the order with `200`. `/resend` raises each order's version by one and sends a fresh full `order.placed`. Built in Phase 6 (the routes, the idempotency table `idempotency_keys` in the `api` app, and `shazlo/api/internal/`).

**Bulk stock.** Each row stands alone: a row that fails does not stop the others and does not make the call fail. Another vendor's variant, and a variant that does not exist, are both reported as that row's `code: "not_found"` **inside a `200`**, never as a `404` for the call. The `200` is a successful answer, so it is stored under the `Idempotency-Key`: the same key again returns the same answer, failed rows included, and the same key with a corrected body is `409 idempotency_conflict`. To retry only the rows that failed, send **a new key** with just those rows (for `stale_version` with the `extra.version` the row reported). The rows are applied lowest variant id first whatever order they were sent in; the results come back in the order sent.

**Versions.** `GET /versions` returns every order's and every stock row's current `version`, orders first and then stock, by id, 500 to a page. `kind` is a comma-separated list of `order` and `inventory` in lower case, or empty for both; if `kind` is repeated only the last one counts. Use the same `kind` on every page of one walk: a cursor remembers where in the combined list it stopped, so one used with another `kind` can skip rows or answer an empty page. A `cursor` is only ever the previous page's `next_cursor`, unchanged (`null` on the last page).

**Timeouts.** 3 seconds for a command. A bulk stock call of 500 rows can take several seconds (about 10 seconds on a developer machine when none of the 500 variants exists), so give it a much longer timeout, for example 30 seconds. On a timeout vendor-admin returns `service_unavailable` to the portal; core may or may not have done the command, and section 8.5 says how to find out safely.

### 8.3 Event delivery

**From the vendor portal to core** (ADR 0010): the portal's own publishing contract, adopted unchanged, in `contracts/publishing/`. `POST /internal/v1/events`, signed the portal's way (`X-Shazlo-Key-Id`, `X-Shazlo-Timestamp`, `X-Shazlo-Signature`: `v2=` and the hex HMAC-SHA256 of the timestamp, method, path, query and raw body, keys `VENDOR_PUBLISHING_KEYS`, 60 seconds of clock difference allowed), with `Idempotency-Key` equal to the body's `event_id`. The envelope is `{event_id, type, version, occurred_at, producer: "vendor-api", aggregate {type, id}, payload}`; `version` is the aggregate's, monotonic per aggregate. Response `200 {event_id, status}`, status `accepted`, `duplicate` or `stale`; the same `event_id` with a different body is `409 idempotency_conflict`; a body over 256 KB is `413`. The portal's retry schedule, dead letter and nightly reconciliation (`GET /internal/v1/versions?aggregate_type=...`) are in its contract. A `422` stores nothing, not even the inbox row: correct the event and send it again under the same `event_id`. A NUL character, a NaN or infinity and nesting deeper than 8 levels are found while the envelope is read and answer `422 validation_error`; every other payload rule answers `422 invalid_event`.

**From core to vendor-admin**: core's own envelope `{event_id, type, version, occurred_at, producer: "core", payload}` in `contracts/events/`, signed core's way (section 8.1: `X-Service: core`, secret `INTERNAL_HMAC_SECRET_OUTBOUND`), as `POST {VENDOR_ADMIN_BASE_URL}/internal/v1/events`. `version` is the event type's shape version (always 1); the entity's version is `payload.version`. Every payload also carries `occurred_at`, the time of the change. How core sends them (`shazlo/orders/publisher.py`):
- **Off until switched on** (`OUTBOX_PUBLISHING_ENABLED`, default off), because no receiver exists yet. While off, events wait in the outbox and nothing is lost; switched on, the backlog goes out in order.
- **Every minute** (Celery beat), in **version order for each order**: an order's event is sent only once every earlier event of that order has been delivered, so `order.placed` always comes first. Events of different orders are not ordered.
- **Delivered** on `200` or `202` with `status` `accepted`, `duplicate` or `stale`. **Refused for good** on `400`, `409`, `413` or `422`: the event itself is wrong and sending it again cannot help. **Tried again** on anything else (no answer, `401`, `403`, `404`, `405`, `429`, `5xx`, a redirect, which is never followed): after 1 minute, 5 minutes, 30 minutes, 2 hours and 12 hours, each with a new nonce. After the sixth try it has **failed for good**: an error is logged (`outbox event failed for good`, without the payload) and counted (`outbox.deliveries` with `outcome=failed`).
- **A failed event holds back its order's later events** until an admin sends it again (Django admin, Orders, Outbox events, filter "Failed", action "Send the selected failed events again"), which starts its tries over. Events cannot be added, edited or deleted there.
- **At least once.** A publisher claims an event before sending it, so two publishers never send it at the same moment, and holds no lock during the call. If a publisher dies mid-call its claim runs out and the event is sent again: the receiver must ignore an `event_id` it has already handled.
- **`customer.deleted`**: a five-minute sweep blanks the name, phone, address and note on every order of a deleted account and writes the event in the same transaction (account deletion itself cannot reach orders). A customer with no orders gets no event. An order that slipped in after the deletion is erased by the next run, with another event.
- Events written by core before the publisher was built (2026-12-14) lack fields the contract requires (`from_status`, `order_ids`, `due_at`, `occurred_at`). A receiver that checks the schema refuses them. **Open point:** an event that can never be delivered holds its order back for good, since sending it again fails again and there is no way yet to skip it.

### 8.4 Event catalog

| Event | From to | Payload fields | Receiver action |
| --- | --- | --- | --- |
| `brand_profile.published` | vendor portal to core | `vendor_id`, `slug`, `brand_name`, `tagline`, `about`, `logo_url`, `banner_url`, `website_url`, `instagram_handle`, `categories`, `price_range {min_paise, max_paise}`, `published_at`; proposed by core: `city`, `sells` | Upsert the brand profile (`catalog_brandprofile`): the Stores screen and the brand name on every card and new order. The vendor's products waiting for it (`awaiting_profile`) become `approved` (into the feed once embedded) |
| `brand_profile.unpublished` | vendor portal to core | `vendor_id`, `reason` (`withdrawn`, `vendor_suspended`, `rejected_after_publish`), `unpublished_at` | The profile stops being shown and the vendor's approved products wait again (`awaiting_profile`). Remembered if it comes first, so an older publish is `stale` |
| `product.published` | vendor portal to core | `product_id`, `vendor_id`, `sku`, `title`, `description`, `category`, `subcategory`, `gender`, `fabric`, `variants [{variant_id, sku, size, color, price_paise, mrp_paise}]` (at least one), `images [{url, position, alt}]` (1 to 10, https), `weight_grams`, `returnable`, `return_window_days` (required when returnable), `published_at` | Upsert `catalog_items`: `approved` if the vendor's brand profile is published, else `awaiting_profile` (never shown); `category_slug` is made from `category`; the price range from the variants; the commission is the vendor's known rate or none (then not buyable). A variant left out is no longer offered. Schedule the embedding. It creates **no** `inventory` row: a variant has no stock row until its owner's first count (`PUT /internal/v1/inventory/{variant_id}` with `expected_version` `0`). A product belongs to the vendor that first published it |
| `product.unpublished` | vendor portal to core | `product_id`, `vendor_id`, `reason` (`withdrawn`, `archived`, `back_in_review`, `vendor_suspended`, `rejected_after_publish`), `unpublished_at` | `status = hidden`, `feed_eligible = false`. For a product core has not seen yet the unpublish is remembered (a tombstone) so an older publish cannot bring the product back |
| `vendor.status_changed` | vendor portal to core | `vendor_id`, `status` (`approved`, `rejected`, `suspended`), `reason`, `changed_at` | Hide or show that vendor's items; block checkout for a vendor that is not approved |
| `vendor.commission_changed` (**proposed by core**, `contracts/publishing/proposed/`) | vendor portal to core | `vendor_id`, `commission_bps`, `effective_from` | Set the rate on the vendor's products, for new orders. Until it arrives the vendor's products cannot be bought |
| `order.placed` | core to vendor-admin | Full order snapshot: ids, vendor, customer id, name, phone, address, items, prices, totals, commission, payment method and status, timers, `version` | Insert `vendor_orders` and items; email the vendor |
| `order.status_changed` | core to vendor-admin | `order_id`, `number`, `vendor_id`, `from_status`, `to_status`, `payment_status`, `reason`, `occurred_at`, `version` | Update the copy; notify the vendor if needed |
| `payment.captured`, `payment.refunded` | core to vendor-admin | `order_ids`, `amount_paise`, `reference`, `occurred_at` | Mark payment state on the copy; feeds statements |
| `order.confirmation_overdue` | core to vendor-admin | `order_id`, `vendor_id`, `due_at` | Send the reminder email |
| `customer.deleted` | core to vendor-admin | `customer_id` | Blank name, phone and address on that customer's orders |

Rules: events are add-only (adding a field is allowed; removing one needs a new `type`); the receiver ignores an event whose version is not higher than the stored one (for the portal's events the envelope's `version`; for core's, `payload.version`; for a vendor, Core keeps one version for status events and a separate one for commission events); ordering between different entities is not guaranteed and must not be assumed. Core refuses a product event that would take over what it does not own: another vendor's product (`vendor_id` differs), an item core holds from the old catalog, a `variant_id` that another product already holds or has stock under. The customer push notification is sent by **core** at the moment it changes an order status; it does not depend on any event.

### 8.5 What the sender does with each answer

| Answer | What it means | What the sender does |
| --- | --- | --- |
| `200`, `202` | Done. A `200` for bulk stock can still hold rows with `ok: false` (section 8.2) | Nothing more. `duplicate` and `stale` for an event are successes too |
| `401 unauthenticated` | Core refused the call: wrong secret, clock more than 60 seconds apart, a nonce used before or of the wrong shape, wrong `X-Service`, no secret configured. The same body for all of them | **This attempt is final**: do not resend the same request (its nonce may be spent). Check the clock and the secret. Once they are right, a **new** request, with a new nonce and a new timestamp, is fine |
| `403 forbidden` | A vendor user called an admin-only command | Do not retry: the sender is wrong |
| `403 vendor_not_approved` | The vendor is not approved | Do not retry until the vendor is approved again |
| `404` with the error body (`not_found`) | No such order, return or variant, or not that vendor's | Do not retry |
| `404` or `405` without the error body | A wrong URL, a trailing slash, another letter case, or a wrong verb | A bug in the sender: fix it, do not retry |
| `409 idempotency_conflict` | The key was already used for a different request (another body, or another actor) | **Do not retry**. Use a new key only for a really new command |
| `409 stale_version` | The stock count was not applied: the row changed since (an order reserved units, or another count came in). `extra.version` is the current version | Read again, see "A stock count that was refused or timed out" below |
| any other `409` | The state forbids the command (`invalid_transition`, `amount_mismatch`, ...); the code and `extra` say why | Do not retry as it is; tell the person |
| `413 payload_too_large` | The body is over 2,621,440 bytes | Final: send less (a bulk call has at most 500 rows) |
| `422` | The request is wrong and nothing was done (`validation_error`, `invalid_event`, `unknown_event_type`) | Fix it and send it again as a new request. For an event: **under the same `event_id`**, because core stored nothing |
| `429 rate_limited` | More than 600 calls in the current fixed 60-second window | Wait for `Retry-After`: whole seconds to the end of the window (also `extra.retry_after`), then send again with a new nonce. The refused call used up its nonce and still counted |
| `503 service_unavailable` | Core cannot reach the store that remembers nonces and will not guess. **Nothing was done.** There is no `Retry-After` | Retry with a new nonce after a back-off, keeping the `Idempotency-Key` |
| `500`, `502`, a timeout, a dropped connection | Unknown: the call may or may not have been done | Retry as described next |
| `301`, `400` from Django (a plain page) | The call went to the wrong place: plain http, or a `Host` core does not know | Fix the call (the paragraph "Where core is" above) |

**Retrying after a timeout.** Always with a **new nonce** and a new timestamp.

- A command with an `Idempotency-Key` (bulk stock, payment collected, refund, resend): send it again with the **same** key and the same body. If the first attempt is still running, the second waits for it and returns its answer; if it is finished, the second gets its stored answer. Either way the command was done once.
- A state change (confirm, ship, cancel, deliver, delivery details, a return decision, closing a return) carries no key and needs none: repeating it on an order already in that state returns the order with `200` and changes nothing. A return decided the other way is `409 already_decided`.
- An event: send it again, unchanged, from the outbox (section 8.3). `duplicate` means the first attempt got through.

**A stock count that was refused or timed out.** `PUT /inventory/{variant_id}` carries no key. If the first attempt timed out but was applied, sending it again with the same `expected_version` answers `409 stale_version`, exactly as it does when somebody else counted in between, and core cannot say which of the two happened. What core gives you is the current `version` (in `extra.version`); `on_hand` and `reserved` come back only in the answer to a successful count, and `GET /versions` lists versions only. A count is a *set*: sending the same count again with `expected_version` set to that current version ends with the same stock whether or not the first attempt was applied (only the version goes up once more). Do that when the person's count still stands. If another person may have counted in the meantime, the screen the first count was made on is out of date: say so and let the person look again before counting. A count for a variant that has no stock row yet is sent with `expected_version` `0`; a `stale_version` with `extra.version` `0` means that no row exists, so any other `expected_version` is wrong.

**The error body** is `{"message": "...", "extra": {"code": "..."}}`. For a request that is wrong, `extra` also holds one of two things: `problems`, a list of at most 20 lines such as `"body.body.amount_paise: Input should be greater than or equal to 1"` (schema checks: the type, range, length or presence of a field), or `fields`, an object keyed by a name (`vendorId`, `declineReason`, `reason`, `X-Actor`, `Idempotency-Key`, `kind`, `cursor`, ...) whose value says what is wrong (checks made by the rules). A body that is not JSON has neither. These codes carry what the sender needs next: `stale_version {version}`, `below_reserved {reserved}`, `amount_mismatch {expected}`, `refund_too_large {refundable}`, `invalid_transition {from, to}` (courier details give `from` only), `invalid_payment_state {from, to}`, `not_delivered {status}`, `refund_not_pending {status}` and `rate_limited {retry_after}`. `contracts/README.md` has the table.

## 9. Rate limits and idempotency

| Operation | Service | Limit (per) | Idempotency |
| --- | --- | --- | --- |
| `startSession` | core | 30 per hour per IP and 10 per minute per person | Safe to repeat: the same person gets the same account |
| `completeSignUp` | core | 10 per hour per person | n/a |
| `accountDelete` | core | 5 per day per person | n/a |
| Vendor `login` | vendor-admin | 10 per minute per IP and 5 per hour per account | n/a |
| Admin `login` | vendor-admin | 5 per minute per IP | n/a |
| Core's Django admin login (`POST /<DJANGO_ADMIN_URL>login/`) | core | 5 per minute per IP and 10 per hour per username from any IP (spaces trimmed and NFKC as Django reads it; kept hashed). Checked before the password, so a refused attempt costs no hash; refused with 429 and `Retry-After`. Lets attempts through if Redis is down, like every limit here | n/a |
| `POST /public/vendor-applications` | vendor-admin | 5 per hour per IP; one open application per email | Same email returns the existing application |
| `POST /public/contact` | core | 5 per hour per IP | n/a |
| `swipeRecord` | core | 300 per minute per user | `clientEventId` |
| `orderPlace` | core | 10 per minute per user | The `idempotencyKey` argument (required), unique per customer |
| `checkoutStart`, `checkoutConfirm`, `checkoutCancel` | core | 30 per minute per user, together | Start: `idempotencyKey`; confirm: the attempt id |
| `feed`, `feedFilterOptions`, `stores` | core | 60 per minute per user (one count, shared with `feedRestart`) and 600 per minute per IP, each counted across all three. The per-user limit is checked first, so requests it refuses do not count against everyone else on the same IP (B22: guests cost nothing to create, so the per-IP limit stops many guests on one network; IPv6 is counted by /64) | n/a |
| `addressSave`, `addressDelete` | core | 30 per minute per user, together | n/a |
| `deviceRegister`, `deviceUnregister` | core | 30 per minute per user, together | The push token: registering it again moves it, not duplicates it |
| `serviceability` (public) | core | 300 per minute per IP | n/a |
| `reviewSubmit` | core | 10 per hour per user | The order item: one review each, a repeat edits it |
| `productReviews` | core | 120 per minute per IP | n/a |
| `reviewPhotoUploadUrl` | core | 20 per hour per user | n/a: each call is a new key |
| `closetInvitePreview` (public), `GET /api/v1/public/products/{id}` | core | 60 per minute per IP each | n/a |
| Razorpay webhook | core | Provider IPs only plus signature | Event id |
| Image presign | vendor-admin | 60 per hour per vendor | n/a |
| Stock set | vendor-admin | 120 per minute per vendor | `expected_version` |
| Internal API | both | 600 per minute per direction | Command key, `event_id` |
| Other core writes | core | per user: cart 120 per minute, closets 60 (joins 10), order changes 30, swipes 300 | n/a: GraphQL reads no `Idempotency-Key` header |
| Core reads by the signed-in owner (`me`, `cart`, `addresses` (at most 10), `orders` and `likedProducts` (both paged), `order`, `closet`, `checkoutAttempt`, `checkoutAttemptByKey`, `myReview`) | core | not limited: each is an indexed query filtered by the owner | n/a |
| `closets` | core | not limited. Not paged: every closet the person is in (at most 50, each up to 500 items) comes in one answer | n/a |
| `product` | core | not limited: one product by its id, open to guests (catalog data, not the person's own) | n/a |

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
- Core's own Django admin (users and serviceable pincodes) is served on the public Core host at `DJANGO_ADMIN_URL` (default `admin/`), with Django's session and CSRF protection. No documented rule puts it behind Cloudflare Access; its login is rate-limited per IP and per username (section 9). Nothing creates a staff account: one exists only if an operator runs `createsuperuser`.
- Presigned or signed upload URLs expire in minutes and are locked to the declared type and size.
- Webhook bodies are verified before parsing; events are stored once.
- Internal HMAC over the method, path, query, body, sender, actor, idempotency key and a one-time nonce (section 8.1), with a 60 second window and a different secret per direction; a replayed nonce is refused, and if the nonce store is down core refuses (503) rather than guess; `/internal/*` blocked on every public hostname and reachable only on the Docker network; a body over 2,621,440 bytes is refused (`413`) before the signature is looked at; commands record `X-Actor` in the order's status history (`order_status_events.actor_id`, for every command that moves an order) and in one log line per command. Core has no audit-log table (the `audit_log` of section 6 is in the vendor-admin database).
- GraphQL (core): in production only persisted queries run, and query text is refused before it is parsed (section 3); bodies over 64 KiB are refused (`413`); no queries by GET; size, depth and alias limits; no introspection in production. Text no database can hold (a NUL character, a lone surrogate) is refused with `validation_error` before anything runs, naming the variable in `extra.fields` (`input.line2`); an empty selection (`orders {}`) is refused with a plain message.
- Every answer of core carries a `Content-Security-Policy` header (`config/settings/csp.py`): scripts, styles and forms from core itself only, images from core and (for review photos in the admin) the R2 endpoint, and no framing. The development settings loosen it for GraphiQL and the API docs, which are served nowhere else.
- Django admin actions that change something (approve or reject reviews, resend outbox events) need the model's `change` permission; `view` alone only shows the page.
- App Check (core, B7a: **monitor mode, nothing is refused**): every GraphQL operation's `X-Firebase-AppCheck` token is verified locally against Google's published App Check keys (JWKS, cached like the ID-token keys): RS256, `typ` JWT, issuer exactly `https://firebaseappcheck.googleapis.com/<project number>`, `projects/<project number>` in the audience, not expired; the app id is the subject. The outcome (`valid`, `missing`, `invalid`, `expired` (only for a token that is otherwise ours), `unavailable` when Google's keys cannot be fetched, or `error` when the check itself fails, which is logged with its traceback and never fails the operation) is counted in the metric `app_check.requests` by outcome and operation type (query or mutation). Every outcome other than `valid` is logged as `App Check token not valid` with the fields `outcome`, `operation_type` and `operation` (the operation name, cut to 100 characters), never the token. The check never waits for Google except for a new process's first key fetch: expired keys are used (up to the stale limit) while a refresh runs behind the request, and a key id not yet known counts as `invalid` (`unavailable` if the keys have expired) until that refresh lands. A query GraphQL itself refuses is not counted. Off while `FIREBASE_PROJECT_NUMBER` is empty; production refuses to start without it. Enforcement (B7b: refuse `startSession` and every mutation without a valid token, code `app_check_failed`) comes after a 7-day monitor shows at least 99% of mutations valid.
- Logs never contain passwords, tokens, HMAC secrets, card or payment details, or message bodies; `X-Request-Id` is the shared trace key.

## 12. Testing and clients

- Typed clients are generated: GraphQL types for the app (schema export plus codegen), an OpenAPI client for the portal (from the vendor-admin OpenAPI file).
- **Contract tests** run in CI in both repos against `schema.graphql`, the vendor-admin `openapi.json`, `internal-api.openapi.json` and the event JSON Schemas. Vendor-admin tests call a stub core built from the contract; core tests post sample events to a stub vendor-admin receiver.
- **Concurrency tests** in core: many parallel checkouts for the last unit; webhook replay; the same `Idempotency-Key` twice.
- An **end-to-end script** on staging places an order, confirms and ships it through the vendor-admin API, marks it delivered and collected, and checks both services' copies and the customer push; it runs before each release.
- Each endpoint has tests for success, wrong role or wrong audience, someone else's object (expects 404), bad input, and (for writes) a repeat with the same idempotency key.

## 13. Open items

Final REST versus GraphQL for the app (core only); the portal fallback; WhatsApp inbound replies as a confirm channel; customer return endpoints on the MVP; share links by invite token versus closet id during the transition; whether the unpaid online order window is 15 minutes; stock reservation expiry for cash orders (Q40); admin order screens UI (Q38). Tracked in `open-questions.md`. Decided and closed: commerce and stock in core, vendor identity separate, portal in React, product edit review rules, commission (15%), return window (7 days), confirmation window (4 business hours).
