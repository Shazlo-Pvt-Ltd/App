# B23: ratings and reviews, plan

Written 2026-12-14. Applies to `shazlo-server/`. Checkpoint 1 merged in #122; checkpoint 2 built on branch `core/b23-review-photos` on 2026-12-15, with these confirmed details: photos at most 5 MB (JPEG, PNG or WebP, up to 5 a review), upload links valid 10 minutes, view links valid 1 hour, a private bucket, unused uploads deleted after a day, rejected reviews' photos 30 days after the decision, deleted accounts' photos on the next hourly sweep, `USE_R2` off by default. Branch `core/b23-reviews`, from `main` after #121 (B1). Item B23 of the app's backend dependency register (`app-expo/docs/architecture.md` section 18), and of `docs/core-build-plan.md`.

## 1. What it delivers

Customers who received an item can rate it (1 to 5) and write about it. Reviews are shown only after an admin approves them. Products show an average rating once they have enough approved reviews. Checkpoint 2 adds photos.

## 2. Decisions

Confirmed by the product owner on 2026-12-14:

| # | Question | Decision |
| --- | --- | --- |
| 1 | Where reviews live | A new app, `shazlo/reviews/`, a sibling of `orders`, `feed` and `closets` in the layer rules. It owns reviews, their photos and moderation, and keeps customer content apart from the money and stock code in `orders`. The check that needs both (was this item delivered to this person) is in the api layer, like `closetAddToCart` |
| 2 | Who may review | A signed-up customer, for an item in one of their own orders that has been delivered (`delivered_at` is set), even if it was later returned or refunded |
| 3 | Account deletion | The rating and text stay, shown with no name; the person's photos are deleted (checkpoint 2) |
| 4 | Location data in photos | The app re-encodes each photo before upload, which drops it. Core documents the rule and does no image processing |
| 5 | When an average is shown | From 3 approved reviews (`MIN_REVIEWS_SHOWN`) |

Defaults (from the design, not separately confirmed):

- One review per order item. Sending one again edits it; an edit goes back to pending.
- Moderation before showing: new and edited reviews are hidden until approved in the Django admin. Only approved reviews are listed and counted.
- Scraped big-label items cannot be bought in Shazlo, so they never get reviews.
- Rate limits: writing 10 an hour per person; reading 120 a minute per network address.

## 3. Data

- `reviews.Review`:
  - `author` (user) and `order_item_id`, unique;
  - `product_id`, plain ids, since `reviews` may not import `orders`;
  - `rating` 1 to 5 and `body` at most 1,000 characters, both with database checks;
  - `status` (`pending`, `approved` or `rejected`), with `decided_at` and `decided_by`;
  - `approved_at`, used for paging;
  - created and updated times.
- `reviews.ReviewPhoto` (checkpoint 2): the review, a storage key and a position (at most 5).
- `catalog.ProductRating`: `product`, `rating_sum`, `rating_count`. It is a read table written by `reviews` in the same transaction as a review entering or leaving `approved`. Product reads take the average from one row, the way `VariantStock` serves stock.

## 4. API

| Operation | Who | What |
| --- | --- | --- |
| `reviewSubmit(orderItemId, rating, body)` | customer | create or edit the person's review of that item; returns it with its status |
| `myReview(orderItemId)` | customer | the person's own review of that item, in any status, or null |
| `productReviews(productId, cursor, limit)` | anyone with a session | approved reviews, most recently approved first, 20 a page; the author's first name only |
| `Product.rating` | anyone with a session | `{average, count}`, null below 3 approved reviews |
| `reviewPhotoUploadUrl(contentType, sizeBytes)` | customer | checkpoint 2 |

New error code: `review_not_allowed` (the item was not delivered). A missing order item and someone else's look the same (`not_found`).

## 5. Checkpoints

| # | Contents |
| --- | --- |
| 1 | The app, models and migrations, the eligibility check, submit and edit, admin moderation, the rating table, `Product.rating`, `productReviews`, `myReview`, rate limits, docs, Postman |
| 2 | Photos: the R2 client (switched off by default, a fake in tests), upload links, photo keys on submit, signed links to view approved photos, sweeps for unused uploads and rejected photos, photos in the admin, photo deletion on account deletion |

Each checkpoint stops for review. Nothing is pushed or merged by Claude.

## 6. Not included

Vendor replies, "helpful" votes, reporting a review, and push prompts to write one. The app's designs have no "write a review" screen yet; the backend does not depend on it.
