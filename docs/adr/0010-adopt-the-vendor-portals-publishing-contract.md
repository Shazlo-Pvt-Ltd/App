# ADR 0010: Core adopts the vendor portal's publishing contract

- Status: accepted (2026-11-25)
- Deciders: product owner, Core
- Updated: 2026-12-24. The portal changed its signing on 2026-12-23 to cover the method, path and query too (`v2=`). Core's copy and its receiver follow; the table below shows the first version
- Related: ADR 0007 (Core and the vendor-admin service), `contracts/publishing/`, the vendor portal's ADR 0003 ("Central-app publishing contract", `Shazlo-Pvt-Ltd/shazlo-vendor-portal-web`)

## Context

Core and the vendor portal each wrote a contract for the events the portal sends Core, at about the same time, without agreeing one. Neither was accepted by the other side, and they were incompatible:

| | Core's draft (`contracts/`, 2026-11-12) | The portal's (ADR 0003, draft v0.1, 2026-10-23, updated 2026-11-19) |
| --- | --- | --- |
| Signing | `X-Service`, `X-Timestamp`, `X-Nonce`, `X-Signature` over a 10-field text | `X-Shazlo-Key-Id`, `X-Shazlo-Timestamp`, `X-Shazlo-Signature` over `"{timestamp}.{body}"`, with key ids for rotation |
| Envelope | shape version 1; the entity version inside the payload | the aggregate's version; an `aggregate {type, id}` |
| Product | vendor name, commission, category slug and name, price range in the payload | sku, free-text category and subcategory, weight, image alt; no vendor name or commission |
| Event types | product published, updated, unpublished; vendor status and commission | brand profile published and unpublished; product published and unpublished; vendor status |

Every event the portal sends would have been refused by Core. The portal's sender, outbox, worker, reconciliation and stub receiver were already built and tested against its own contract.

The app's final designs (app ADR 0007) need data the portal's contract carries and Core's did not: a brand page per store (name, logo, categories), for the Stores screen and the name on every card and order.

## Decision

1. **Core adopts the portal's contract unchanged** for the events the portal sends: its signing, envelope, payloads, answers and reconciliation call. The files are copied, unchanged and pinned to a commit, into `contracts/publishing/`. Core's other internal calls (commands, Core's reconciliation of orders and stock, the events Core sends) keep Core's contract.
2. **A vendor's products are shown only while its brand profile is published.** A product that arrives before the profile is stored as `awaiting_profile` and appears when the profile arrives, so no card or order ever shows an empty brand name.
3. **Products cannot be bought until the vendor's commission is known.** The portal's contract does not carry the rate yet, and its own data says "no row means no rate, there is no default". Core never prices an order at a made-up rate.
4. **Core proposes additions instead of changing the portal's files**, each accepted by Core today as optional: a `vendor.commission_changed` event, and `city` and `sells` on the brand profile. Each is data the portal already keeps. Size charts and pay-on-delivery choices follow with the features that need them.
5. **One path, two callers.** `GET /internal/v1/versions` serves both reconciliations; the signing headers decide which, and each caller may use only its own parameters.

## Consequences

- The portal can publish to Core as built. Core's tests check the portal's worked signing example and that every one of its examples is accepted.
- Core rewrote its event receiver and tests; Core's old inbound event schemas are gone. `product.updated` no longer exists (a `product.published` carries the full state).
- Until the portal sends commissions, no vendor product can be bought. That is safe, and visible: `Product.buyable` is false.
- A replayed event within the 60-second window is not refused by the signature (the portal's scheme has no nonce). It is harmless: Core de-duplicates on `event_id`, and the same id with a different body is refused (`409`).
- The two signing schemes on one API are a second thing to keep secure. Each has its own keys, its own production checks and its own tests.

## Rejected

- **Keeping Core's contract and asking the portal to change.** Its sender was built and tested; Core's was not used by anything.
- **Merging the two into a third contract.** More work for both sides, and a third draft to agree.
- **A default commission until the real one arrives.** Orders priced at a guessed rate cannot be corrected afterwards.
- **Showing products with a placeholder brand name.** Orders keep the name they were placed with, so a placeholder would stay on them.
