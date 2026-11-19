# Contract between Core and the vendor-admin service

**Status: DRAFT, written by Core on 2026-11-12. Not yet agreed with the vendor-admin team.**

`docs/05-api-design.md` section 8 says this folder is owned by the portal repo, with a pinned copy in Core. It did not exist, so Core wrote a first version from that section, using Core's real error codes and the shapes Core actually sends, so there is something to build and test against. Treat every file here as a proposal. **If the vendor-admin team changes a shape, say so out loud and change it here and in the tests in the same pull request.**

## What is here

| File | What it defines |
| --- | --- |
| `internal-api.openapi.json` | The signed HTTP calls: commands from vendor-admin to Core (confirm, ship, cancel, deliver, payment collected, delivery details, refund, return decision, set stock one and bulk, versions, resend), `POST /internal/v1/events` (both directions) and `GET /internal/v1/ping` |
| `events/envelope.schema.json` | The wrapper around every event: `event_id`, `type`, `version`, `occurred_at`, `producer`, `payload` |
| `events/<type>.schema.json` | One payload per event type, each with a valid example |

Core's tests check its own traffic against these files (`shazlo-server/shazlo/api/tests/test_contract.py`, `test_internal_events.py`): every schema is valid, every example validates, every error code a command can return has a status, every inbound example is accepted, and (from checkpoint 4) every event Core sends validates.

## Rules

- **Add-only.** A new field may be added to a payload. Removing or changing one needs a new event `type`. Receivers ignore fields they do not know (`additionalProperties` is true).
- **Signing.** Every call carries `X-Service`, `X-Timestamp`, `X-Signature` (lower-case hex `HMAC_SHA256(secret, timestamp + "." + raw body)`) and `X-Request-Id`; commands add `X-Actor` (`vendor_user:<uuid>` or `admin_user:<uuid>`). One secret per direction. A timestamp more than 60 seconds from the receiver's clock, a bad signature, the wrong `X-Service` or no configured secret all give the same `401` body, so a caller learns nothing about which check failed. `POST` bodies are signed over the exact bytes sent, so do not re-serialise.
- **Rate limit.** 600 calls a minute per direction. It counts only calls with a valid signature, so forged calls cannot use up the real sender's budget. Over the limit: `429` with `Retry-After`.
- **Events sent to Core.** The envelope must have `producer: "vendor"` and `version: 1` (the version of the event type's shape: Core refuses a shape it does not know). `event_id` must be a UUID. Core accepts only `product.published`, `product.updated`, `product.unpublished`, `vendor.status_changed` and `vendor.commission_changed`; an event of any other type, including Core's own (`order.placed` and the rest), is refused as `unknown_event_type`. The answer is `200 {"status": "accepted" | "duplicate" | "stale"}`.
- **What an event may carry.** An event that breaks one of these limits is refused whole: `422 invalid_event` (or `validation_error` when the envelope itself is wrong), a list of what is wrong in `extra.problems` (at most 20 lines), and nothing stored, not even the inbox row, so the same event can be corrected and sent again under its `event_id`. In any payload: no NUL character in a string or a key, no NaN or infinity, at most 8 levels of nesting (the payload is level 1). `occurred_at` and `effective_from` must fall between the years 2000 and 2199 (UTC). Every `version` is at most 2147483647. For a product: prices at most 2147483647 paise, at most 20 images and 200 variants, at most 50 attributes (names up to 80 characters, 8192 bytes as compact JSON in all), `description` up to 5000 characters, `size`, `color` and `angle` up to 40, and each image `url` is `http` or `https` with a host and no user name or password (Core hands it to the embedding service). The exact bounds are in `events/*.schema.json`; `test_contract.py` keeps them equal to what the code enforces.
- **Who owns what.** A product belongs to the vendor that first published it. An event with a different `vendor_id` for an existing product, any event about an item Core holds from the old catalog, a `variant_id` that another product already holds (a hidden product keeps its variants), or the same `variant_id` twice in one payload is refused with `422 invalid_event`.
- **Versions.** The payload `version` is the entity's version; a receiver ignores an event whose version is not higher than the one it holds (answer `stale`). For a vendor, Core keeps **one version for status events and a separate one for commission events**, so a commission change that was made before a status change but arrives after it is not thrown away. A `product.unpublished` for a product Core has not seen yet is remembered (acknowledged `accepted`): a `product.published` or `product.updated` for it with a version at or below the unpublish's is `stale`, and one with a higher version is a republish and puts the product on sale.
- **Vendors.** A vendor Core has never heard of counts as approved. Any status other than `approved` hides the vendor's products from the feed and from product reads, stops new cart lines and checkouts (`vendor_not_approved`) and stops confirming waiting orders. Shipping, cancelling and returns still work. When a vendor is approved again everything comes back at once. A `vendor.commission_changed` sets the rate on all of the vendor's products and applies to **new** orders only; once Core holds a vendor's rate it wins over the `commission_bps` copy inside a later `product.published`, so one vendor's products never carry two rates.
- **Who is acting.** Every command carries `X-Actor: vendor_user:<uuid>` or `admin_user:<uuid>`; a missing or malformed header is `422 validation_error` and nothing happens. The id is kept in the order's history. A vendor user must also send `vendor_id` (in the body) and Core limits the call to that vendor: another vendor's order, return or stock looks missing (`404 not_found`). An admin may send `vendor_id` or leave it out. Admin-only commands (`deliver`, `delivery`, `payment-collected`, `refund`) answer `403 forbidden` to a vendor user.
- **Commands return the new state.** An order command answers `200` with the order's new state (`OrderState`). Repeating a state change on an order already in that state returns the order with 200 and changes nothing.
- **Idempotency.** An event with an `event_id` already seen answers `duplicate`. Commands that are dangerous to repeat (bulk stock, payment collected, refund) need an `Idempotency-Key` (at most 100 characters; a missing one is `422 validation_error`): the same key and body on the same route returns the first answer and does nothing again, the same key with a different body is `409 idempotency_conflict`. Only successful answers are kept: a refused command leaves no trace, so a retry after the cause is fixed can succeed. Two copies arriving at the same moment cannot both run: the second waits and then gets the first's answer. Keys are kept for a week.
- **Errors.** `{"message": "...", "extra": {"code": "..."}}`. The status comes from the code; the table lives in `shazlo-server/shazlo/api/internal/errors.py` and is tested. It follows the statuses in `docs/05-api-design.md` section 2:

| Status | Codes |
| --- | --- |
| 400 | any business error whose code the table does not list (the status the public API gives every business error; seeing it means a gap to fix) |
| 401 | `unauthenticated` |
| 403 | `forbidden` (a vendor user calling an admin-only command), `vendor_not_approved` |
| 404 | `not_found` (missing, or not that vendor's: the same answer for both) |
| 409 | `invalid_transition`, `payment_pending`, `already_decided`, `not_delivered`, `amount_mismatch`, `online_payment`, `invalid_payment_state`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `refund_sent_by_provider`, `refund_due`, `stale_version`, `below_reserved`, `conflict`, `idempotency_conflict` |
| 422 | `validation_error` (also a body that is not JSON, a text with a NUL character, a number above its limit in `internal-api.openapi.json`, a bulk stock call listing a variant twice; `extra.problems` holds at most 20 lines), `invalid_event`, `unknown_event_type` |
| 429 | `rate_limited` |

## Differences from `docs/05-api-design.md` section 8

Core's services already use these names, so the contract uses them and the design doc will be updated to match: `stale_version` (the doc says `version_conflict`), `below_reserved` (the doc says `stock_below_reserved`).

## Open points for the vendor-admin team to confirm

1. The error codes the design doc does not list, with the statuses given above: `unauthenticated`, `forbidden`, `invalid_event`, `unknown_event_type`, `already_decided`, `not_delivered`, `amount_mismatch`, `online_payment`, `invalid_payment_state`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `conflict`.
2. `payment.captured` and `payment.refunded` carry `order_ids` (a list). Core sends one event per order, so the list has one entry. Is that acceptable, or should one payment covering several orders be one event?
3. The values of `payment_method` (`cod`, `upi_on_delivery`, `online`) and `payment_status` (`pending`, `paid`, `failed`, `refunded`).
4. `product.updated` is the same payload as `product.published`.
5. Bulk stock takes `{"rows": [...], "vendor_id": ...}` of between 1 and 500 rows and answers per-row results. A failed row says why in `code` and `extra` (for example the current `version`) and does not stop the others. A stock count carries `expected_version`; use `0` for a variant that has no stock row yet.
6. `GET /internal/v1/versions` pages with an opaque `cursor`.
7. `POST /internal/v1/resend` is answered by Core raising each order's version by one and sending a fresh full `order.placed` at the new version. (At the same version your service would, correctly, call it stale.) Ids that match no order are skipped; `queued` counts the rest. At most 200 ids.
8. `vendor.commission_changed` is applied when it arrives; `effective_from` is stored but a future date is not waited for.
9. Status and commission events keep separate version counters in Core (see Versions). If the vendor-admin service uses one shared counter that is fine; two separate ones is fine too.
10. The rate on a vendor's products comes from the latest `vendor.commission_changed`, not from the copy in a product event. A vendor-admin service that changes a rate must send the event: a changed `commission_bps` inside a product event alone will not move products whose vendor already has a rate on file.
11. A vendor user must send `vendor_id`, which Core trusts (the call is signed, so it comes from your service). Core cannot check that the user belongs to that vendor; your service must.
12. A cash or UPI `refund` is marked done in the same call, with the admin's id in its `reference` (a refund keeps no actor id of its own). An online refund stays `pending` until the payment provider confirms it.
13. Courier details (`/delivery`) are accepted while an order is confirmed or shipped, raise no event and do not change the order's version.
