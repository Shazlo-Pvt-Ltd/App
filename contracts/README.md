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
- **Signing.** Every call carries `X-Service`, `X-Timestamp`, `X-Nonce` and `X-Signature`; commands add `X-Actor` (`vendor_user:<uuid>` or `admin_user:<uuid>`) and, where they need one, `Idempotency-Key`. `X-Request-Id` is an optional trace id (Core makes one when it is missing); it is not signed and nothing is decided by it. `X-Signature` is the lower-case hex `HMAC_SHA256(secret, text)` of ten values joined by a line feed, in this order: the literal `shazlo-internal-v2`; `X-Timestamp`; the method in upper case; the path, percent-encoded (`urllib.parse.quote(path, safe="/")`); the query with its pairs ordered by name and written out again with `urlencode` (empty if none); the lower-case hex SHA-256 of the raw body; `X-Service`; `X-Actor` (empty if absent); `Idempotency-Key` trimmed (empty if absent); `X-Nonce`. So a captured request is good for that request only: not on another path, method, query, actor or key. `docs/05-api-design.md` section 8.1 has the exact rules and two worked examples with their signatures (also tests in `shazlo/core/tests/test_signing.py`). `X-Nonce` is 16 to 64 characters from `A-Z a-z 0-9 _ -`, new for **every attempt, retries included**: Core accepts each nonce once, for twice the allowed clock skew plus 5 seconds, and refuses a second use. One secret per direction (they must differ; production refuses to start otherwise). A timestamp more than 60 seconds from the receiver's clock, a bad signature, a nonce already used or of the wrong shape, the wrong `X-Service` or no configured secret all give the same `401` body, so a caller learns nothing about which check failed. If Core cannot reach the store that remembers nonces it refuses the call with `503 service_unavailable` and does nothing (it never accepts a call it cannot tell from a replay): retry with a new nonce. `POST` bodies are signed over the exact bytes sent, so do not re-serialise. To rotate the secret without refused calls, Core accepts a second, retiring secret (`INTERNAL_HMAC_SECRET_INBOUND_PREVIOUS`) for a while; the steps are in section 8.1.
- **Rate limit.** 600 calls a minute per direction. It counts only calls that pass every check, the nonce included, so neither forged calls nor replays of a captured one can use up the real sender's budget. Over the limit: `429` with `Retry-After`.
- **Events sent to Core.** The envelope must have `producer: "vendor"` and `version: 1` (the version of the event type's shape: Core refuses a shape it does not know). `event_id` must be a UUID. Core accepts only `product.published`, `product.updated`, `product.unpublished`, `vendor.status_changed` and `vendor.commission_changed`; an event of any other type, including Core's own (`order.placed` and the rest), is refused as `unknown_event_type`. The answer is `200 {"status": "accepted" | "duplicate" | "stale"}`.
- **Versions.** The payload `version` is the entity's version; a receiver ignores an event whose version is not higher than the one it holds (answer `stale`). For a vendor, Core keeps **one version for status events and a separate one for commission events**, so a commission change that was made before a status change but arrives after it is not thrown away.
- **Vendors.** A vendor Core has never heard of counts as approved. Any status other than `approved` hides the vendor's products from the feed and from product reads, stops new cart lines and checkouts (`vendor_not_approved`) and stops confirming waiting orders. Shipping, cancelling and returns still work. When a vendor is approved again everything comes back at once. A `vendor.commission_changed` sets the rate on all of the vendor's products and applies to **new** orders only; once Core holds a vendor's rate it wins over the `commission_bps` copy inside a later `product.published`, so one vendor's products never carry two rates.
- **Who is acting.** Every command carries `X-Actor: vendor_user:<uuid>` or `admin_user:<uuid>`; a missing or malformed header is `422 validation_error` and nothing happens. The id is kept in the order's history. A vendor user must also send `vendor_id` (in the body) and Core limits the call to that vendor: another vendor's order, return or stock looks missing (`404 not_found`). An admin may send `vendor_id` or leave it out. Admin-only commands (`deliver`, `delivery`, `payment-collected`, `refund`) answer `403 forbidden` to a vendor user.
- **Commands return the new state.** An order command answers `200` with the order's new state (`OrderState`). Repeating a state change on an order already in that state returns the order with 200 and changes nothing.
- **Idempotency.** An event with an `event_id` already seen answers `duplicate`. Commands that are dangerous to repeat (bulk stock, payment collected, refund, resend) need an `Idempotency-Key` (at most 100 characters; a missing one is `422 validation_error`): the same key and body from the same actor on the same route and the same id returns the first answer and does nothing again (the id counts however it is spelled, and the body by what it says, so another key order is the same request); the same key with a different body, or from another `X-Actor`, is `409 idempotency_conflict`. Only successful answers are kept: a refused command leaves no trace, so a retry after the cause is fixed can succeed. Two copies arriving at the same moment cannot both run: the second waits and then gets the first's answer. Keys are kept for a week.
- **Errors.** `{"message": "...", "extra": {"code": "..."}}`. The status comes from the code; the table lives in `shazlo-server/shazlo/api/internal/errors.py` and is tested. It follows the statuses in `docs/05-api-design.md` section 2:

| Status | Codes |
| --- | --- |
| 400 | any business error whose code the table does not list (the status the public API gives every business error; seeing it means a gap to fix) |
| 401 | `unauthenticated` |
| 403 | `forbidden` (a vendor user calling an admin-only command), `vendor_not_approved` |
| 404 | `not_found` (missing, or not that vendor's: the same answer for both) |
| 409 | `invalid_transition`, `payment_pending`, `already_decided`, `not_delivered`, `amount_mismatch`, `online_payment`, `invalid_payment_state`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `stale_version`, `below_reserved`, `conflict`, `idempotency_conflict` |
| 422 | `validation_error` (also a body that is not JSON), `invalid_event`, `unknown_event_type` |
| 429 | `rate_limited` |
| 503 | `service_unavailable` (Core cannot tell whether a call is a replay: nothing was done, retry with a new nonce) |

## Differences from `docs/05-api-design.md` section 8

Core's services already use these names, so the contract uses them and the design doc will be updated to match: `stale_version` (the doc says `version_conflict`), `below_reserved` (the doc says `stock_below_reserved`).

## Open points for the vendor-admin team to confirm

1. The error codes the design doc does not list, with the statuses given above: `unauthenticated`, `forbidden`, `invalid_event`, `unknown_event_type`, `already_decided`, `not_delivered`, `amount_mismatch`, `online_payment`, `invalid_payment_state`, `nothing_to_refund`, `refund_too_large`, `refund_not_pending`, `conflict`.
2. `payment.captured` and `payment.refunded` carry `order_ids` (a list). Core sends one event per order, so the list has one entry. Is that acceptable, or should one payment covering several orders be one event?
3. The values of `payment_method` (`cod`, `upi_on_delivery`, `online`) and `payment_status` (`pending`, `paid`, `failed`, `refunded`).
4. `product.updated` is the same payload as `product.published`.
5. Bulk stock takes `{"rows": [...], "vendor_id": ...}` of between 1 and 500 rows and answers per-row results. A failed row says why in `code` and `extra` (for example the current `version`) and does not stop the others. A stock count carries `expected_version`; use `0` for a variant that has no stock row yet.
6. `GET /internal/v1/versions` pages with an opaque `cursor`.
7. `POST /internal/v1/resend` is a command like the refund: it needs `X-Actor` and an `Idempotency-Key`, and a repeat with the same key answers the first answer without raising any version again. It is answered by Core raising each order's version by one and sending a fresh full `order.placed` at the new version. (At the same version your service would, correctly, call it stale.) Ids that match no order are skipped; `queued` counts the rest. At most 200 ids.
8. `vendor.commission_changed` is applied when it arrives; `effective_from` is stored but a future date is not waited for.
9. Status and commission events keep separate version counters in Core (see Versions). If the vendor-admin service uses one shared counter that is fine; two separate ones is fine too.
10. The rate on a vendor's products comes from the latest `vendor.commission_changed`, not from the copy in a product event. A vendor-admin service that changes a rate must send the event: a changed `commission_bps` inside a product event alone will not move products whose vendor already has a rate on file.
11. A vendor user must send `vendor_id`, which Core trusts (the call is signed, so it comes from your service). Core cannot check that the user belongs to that vendor; your service must.
12. A cash or UPI `refund` is marked done in the same call, with the admin's id in its `reference` (a refund keeps no actor id of its own). An online refund stays `pending` until the payment provider confirms it.
13. Courier details (`/delivery`) are accepted while an order is confirmed or shipped, raise no event and do not change the order's version.
