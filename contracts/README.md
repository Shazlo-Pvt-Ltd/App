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
- **Versions.** The payload `version` is the entity's version; a receiver ignores an event whose version is not higher than the one it holds (answer `stale`). For a vendor, Core keeps **one version for status events and a separate one for commission events**, so a commission change that was made before a status change but arrives after it is not thrown away.
- **Vendors.** A vendor Core has never heard of counts as approved. Any status other than `approved` hides the vendor's products from the feed and from product reads, stops new cart lines and checkouts (`vendor_not_approved`) and stops confirming waiting orders. Shipping, cancelling and returns still work. When a vendor is approved again everything comes back at once. A `vendor.commission_changed` sets the rate on all of the vendor's products and applies to **new** orders only; once Core holds a vendor's rate it wins over the `commission_bps` copy inside a later `product.published`, so one vendor's products never carry two rates.
- **Idempotency.** An event with an `event_id` already seen answers `duplicate`. Commands that are dangerous to repeat (bulk stock, payment collected, refund) need an `Idempotency-Key`: the same key and body returns the first answer, the same key with a different body is `409 idempotency_conflict`. Repeating a state change on an order already in that state returns the order with 200.
- **Errors.** `{"message": "...", "extra": {"code": "..."}}`. The status comes from the code; the table lives in `shazlo-server/shazlo/api/internal/errors.py` and is tested. It follows the statuses in `docs/05-api-design.md` section 2:

| Status | Codes |
| --- | --- |
| 400 | any business error whose code the table does not list (the status the public API gives every business error; seeing it means a gap to fix) |
| 401 | `unauthenticated` |
| 403 | `forbidden` (a vendor user calling an admin-only command), `vendor_not_approved` |
| 404 | `not_found` (missing, or not that vendor's: the same answer for both) |
| 409 | `invalid_transition`, `payment_pending`, `already_decided`, `not_delivered`, `amount_mismatch`, `online_payment`, `invalid_payment_state`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `stale_version`, `below_reserved`, `conflict`, `idempotency_conflict`, `request_in_progress` |
| 422 | `validation_error` (also a body that is not JSON), `invalid_event`, `unknown_event_type` |
| 429 | `rate_limited` |

## Differences from `docs/05-api-design.md` section 8

Core's services already use these names, so the contract uses them and the design doc will be updated to match: `stale_version` (the doc says `version_conflict`), `below_reserved` (the doc says `stock_below_reserved`).

## Open points for the vendor-admin team to confirm

1. The error codes the design doc does not list, with the statuses given above: `unauthenticated`, `forbidden`, `invalid_event`, `unknown_event_type`, `already_decided`, `not_delivered`, `amount_mismatch`, `online_payment`, `invalid_payment_state`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `conflict`, `request_in_progress`.
2. `payment.captured` and `payment.refunded` carry `order_ids` (a list). Core sends one event per order, so the list has one entry. Is that acceptable, or should one payment covering several orders be one event?
3. The values of `payment_method` (`cod`, `upi_on_delivery`, `online`) and `payment_status` (`pending`, `paid`, `failed`, `refunded`).
4. `product.updated` is the same payload as `product.published`.
5. Bulk stock takes `{"rows": [...]}` of at most 500 rows and answers per-row results.
6. `GET /internal/v1/versions` pages with an opaque `cursor`.
7. `POST /internal/v1/resend` is answered by Core sending a fresh full `order.placed` for each id at the order's current version.
8. `vendor.commission_changed` is applied when it arrives; `effective_from` is stored but a future date is not waited for.
9. Status and commission events keep separate version counters in Core (see Versions). If the vendor-admin service uses one shared counter that is fine; two separate ones is fine too.
10. The rate on a vendor's products comes from the latest `vendor.commission_changed`, not from the copy in a product event. A vendor-admin service that changes a rate must send the event: a changed `commission_bps` inside a product event alone will not move products whose vendor already has a rate on file.
