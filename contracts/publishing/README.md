# Publishing contract: vendor portal to Core

**Status: adopted by Core on 2026-11-25.** This is the vendor portal's own contract (its ADR 0003, "Central-app publishing contract", draft v0.2), copied unchanged from `Shazlo-Pvt-Ltd/shazlo-vendor-portal-web` at commit `0fedf93f` (`docs/adr/0003-contract/`), last updated 2026-12-24. Core changed its receiver to match it, replacing the shapes Core had drafted on its own (the old `contracts/events/product.*` and `vendor.*`).

| File | What it is |
| --- | --- |
| [`vendor-portal-contract-v0.2.md`](vendor-portal-contract-v0.2.md) | The portal's contract text, unchanged: transport, signing (with worked examples), envelope, payloads, delivery rules, reconciliation |
| [`openapi.yaml`](openapi.yaml), [`schemas/`](schemas), [`examples/`](examples) | The portal's machine-readable parts, unchanged |
| [`proposed/`](proposed) | What Core proposes to add (section 3), written in the portal's style |

Core's tests read these files: every example must be accepted by Core, the portal's worked signing examples must verify (`shazlo/core/tests/test_publishing_signature.py`), and wherever a schema sets a limit Core enforces the same one (`shazlo/api/tests/test_contract.py`). Where a schema sets none, Core's own bound is listed in section 1. If the portal changes a file, copy the new version here, note the commit above, and run Core's tests.

## 1. What Core does with each event

Core's answers to the contract's section 7 questions are its proposed answers, accepted as written, with these specifics:

- **Signing.** As the contract says, with `v2=` only. The contract lets a receiver also accept the older `v1=` while senders migrate; Core had no senders when the portal moved to `v2=` (its pull request 418, 2026-12-23), so it refuses `v1=`, which left the method, path and query unsigned. Core's keys are `VENDOR_PUBLISHING_KEYS` (`k1=secret,k2=secret`; production refuses to start without one, or with a secret shorter than 32 characters or reused from Core's other internal secrets). A refused signature, key or timestamp is `401` with the same body every time, so the sender learns nothing about which check failed (the reason goes to Core's log). Rate limit: 3,000 events a minute per key (the contract's 50 a second), `429` with `Retry-After` above it.
- **`Idempotency-Key`** must equal the body's `event_id`; anything else is `422 validation_error`. The answer is `200 {"event_id": ..., "status": "accepted" | "duplicate" | "stale"}`. The same `event_id` with a different body is `409 idempotency_conflict`. A body over 256 KB is `413 payload_too_large`, before the signature is checked.
- **Aggregates.** `aggregate.type` must match the event type and `aggregate.id` must equal the payload's `product_id` or `vendor_id`; otherwise `422 invalid_event`.
- **`brand_profile.published`** becomes Core's brand page for the vendor (name, slug, logo, banner, tagline, about, categories, price range): the Stores screen and the name on every card and order. **A vendor's products are shown only while its brand profile is published.** A product that arrives first is stored but not shown, and appears when the profile arrives. `brand_profile.unpublished` hides the brand's products again; a product the vendor unpublished stays hidden either way.
- **`product.published`**: `category` is free text; Core makes its category id from it (`"Co-ords & Sets"` becomes `co-ords-sets`, any script kept whole) and shows the text as the category name. `subcategory`, `sku` and `weight_grams` are kept with the product. The price range is worked out from the variants. A variant left out of a republish is no longer offered (its stock stays with it). Images are kept in `position` order; `alt` is kept.
- **Commission.** The contract does not carry it yet (see 3.1). **Until Core has a vendor's rate, that vendor's products are shown but cannot be bought**: no order is ever priced at a made-up rate.
- **`vendor.status_changed`**: anything but `approved` hides the vendor's products and stops new carts and checkouts; orders already placed carry on.
- **Unknown fields** in a payload are ignored, so a new optional field can be sent before Core reads it.
- **Limits Core adds where the contract sets none** (an event over one is refused whole with `422 invalid_event` and the list of what is wrong, so it can be fixed and re-sent under the same `event_id`): at most 200 variants per product; `category`, `subcategory` and each brand category at most 120 characters (and a brand category not empty); at most 20 brand categories; each URL at most 500 characters; prices and `weight_grams` at most 2,147,483,647. Where a schema does set a limit, Core enforces the same one.

## 2. Reconciliation

`GET /internal/v1/versions?aggregate_type=brand_profile|product|vendor&cursor=...&limit=...` (signed the portal's way) answers the contract's `VersionPage`: `{"items": [{"aggregate_id", "version", "state"}], "next_cursor"}`, 200 a page unless `limit` (1 to 500) says otherwise. Products Core never held but whose unpublish it remembers are listed as `unpublished`. For `vendor`, the version is that of the last `vendor.status_changed`.

The same path also serves Core's own reconciliation of orders and stock (`?kind=order,inventory`, Core's signing, `../internal-api.openapi.json`). Which one a call is decided by its signing headers; each caller must use its own parameters.

## 3. Proposed additions (by Core, not yet in the contract)

Core accepts each of these today as **optional**, so the portal can add them when ready. Each is data the portal already keeps (its migration `0011_store_details_commission_size_charts`).

### 3.1 `vendor.commission_changed` (new event type)

The vendor's agreed rate (`commissions.agreed_bps`). Schema and example: [`proposed/vendor.commission_changed.schema.json`](proposed/vendor.commission_changed.schema.json). Aggregate `vendor`; payload `vendor_id`, `commission_bps` (0 to 10000), `effective_from`. A new rate applies to new orders only. The envelope's `type` enum needs `vendor.commission_changed` added.

### 3.2 Two optional fields on `brand_profile.published`

| Field | Type | From | Why |
| --- | --- | --- | --- |
| `city` | string, 2 to 80 characters | `store_details.city` | The Stores screen shows each store's city, and the app filters by location |
| `sells` | `women`, `men` or `both` | `store_details.sells` | The Stores screen shows "Women", "Men" or both |

The portal's schema has `additionalProperties: false` on the payload, so it needs these two properties added before it can send them.

### 3.3 Size charts on the brand profile, and a size group on each product

The app shows a size guide on each product. The portal keeps one chart per vendor and size group (`size_charts`), so Core proposes sending them with the brand profile, which already carries the vendor's full state, rather than as a new event:

| Where | Field | Shape |
| --- | --- | --- |
| `brand_profile.published` | `size_charts` (optional, at most 4) | `[{"size_group": "tops" \| "bottoms" \| "dresses" \| "jackets", "measurements": {"M": {"chest": 96, "length": null}}, "photo_url": "https://..."}]`, one per group |
| `product.published` | `size_group` (optional) | which of the brand's charts the product uses |

The rules are the portal's own (`services/size_charts.py`): each group's measurements (bottoms: waist, hip, inseam, length; tops and jackets: chest, shoulder, sleeve, length; dresses: bust, waist, hip, length), letter sizes and "One size" (bottoms also waist sizes 26 to 40), centimetres above 0 and at most 300 with at most one decimal, `null` for a blank measurement. A republished profile replaces all charts. A product without `size_group`, or whose brand has no chart for it, has no size guide.

### 3.4 Pay on delivery (later)

`store_details.pod_cash` and `pod_upi` say which ways each store accepts payment. Checkout will need them; Core will propose them with checkout.
