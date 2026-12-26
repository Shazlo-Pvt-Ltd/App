# Who can call what: legacy API authentication findings

Reviewed 2026-11-19 against `main` at `baf111e`: every route in `backend/urls.py` and
`api/urls.py`. This file lists the problems and a proposed fix. The debug-page and server
changes shipped with it (see `DEPLOY.md`). The server-only fixes in rollout step 1 below
followed in the next pull request, except the rate limit (E3). Everything else is still
open: requests are not authenticated.

## The problem

No endpoint checks who is calling. The app has no login session or token, and DRF's default
permission (`AllowAny`) lets every request through. Each view reads a `user_id` (a random
UUID) from the request body or the URL and acts as that user. Whoever sends a `user_id` is
treated as its owner, so knowing someone's id is the same as being them.

The ids are not secret:

- `POST /v1/closets/add-collab` returns the `user_id` of every member of a closet to anyone
  who has the closet's id. Closet ids are shared openly: the app's invite is
  `https://www.shazlo.store/closet/<closet_id>` (`app/src/components/ClosetDets.jsx:228`).
- Five routes put the `user_id` in the URL path, so it lands in Cloudflare and Render request
  logs and in anything else that records URLs.

[ADR 0009](../../docs/adr/0009-managed-authentication-firebase.md) (October 2026) says this
database held only test accounts then. Every install of the live app creates its account
here, though, so the exposure grows with each new user.

## Severity

- **Critical**: take over or delete any account, or download every customer's data.
- **High**: read another user's personal data (addresses, orders), change money-related data,
  or run costly or destructive jobs.
- **Medium**: change another user's data, feed or notifications.
- **Low**: nuisance or minor disclosure.

"App" says where `app/src` on `main` calls the route. The store builds may come from
another branch.

## A. Account takeover and deletion

| # | Route | Code | Identity from | What anyone can do | Severity | App |
|---|---|---|---|---|---|---|
| A1 | `POST /v1/auth/signup` | `api/views/user_views.py:278` (`complete_signup`) | body `user_id` | Overwrite the name, email, phone and password of any account. The owner is locked out, and the caller then logs in with the new phone and password. | Critical | `GetStarted.jsx:120`, `AuthScreenProfile.jsx:122` |
| A2 | `POST /v1/auth/google-login` | `user_views.py:38` | body `user_id`, after a valid Google token | If the Google account is new to Shazlo, it is merged into whatever `user_id` was sent, with no check that the target is a guest. Attach your own Google account to someone else's user and sign in as them from then on. | Critical | not on `main` |
| A3 | `POST /v1/auth/delete` | `user_views.py:618` | body `user_id` | Permanently delete any account. The cascade also removes its cart, swipes, addresses and closet memberships. | Critical | `ProfileScreen.jsx:68` |
| A4 | `POST /v1/auth/complete-google-profile` | `user_views.py:126` | body `user_id` | Change any user's phone number and gender. | High | no |

## B. Reading other people's data

| # | Route | Code | Identity from | What anyone can do | Severity | App |
|---|---|---|---|---|---|---|
| B1 | `GET /v1/order/all` | `order_views.py:67` | none | Meant to return every order ever placed: customer name, full delivery address, amount, date. Once any order exists it fails with HTTP 500, because it reads `item.name`, which does not exist. While DEBUG was on, that error page listed the view's local variables, including each order's id and customer name (reproduced locally). Turning DEBUG off closes that, but the full list leaks as soon as the bug is fixed. | Critical | no |
| B2 | `GET /v1/address/<user_id>/` | `address_views.py:44` | path | Read any user's saved delivery addresses. | High | `CartScreen.jsx:74` |
| B3 | `GET /v1/order/user/<user_id>` | `order_views.py:50` | path | Read any user's orders with name and address. It has the same `item.name` crash as B1, so it starts leaking once that bug is fixed. | High (latent) | no |
| B4 | `POST /v1/closets/add-collab` | `closets_views.py:235` | body `closet_id` + `user_id` | Add any user, or yourself, to any closet whose id you have. The response lists `collaborators`, the `user_id` of every member. One invite link exposes everyone in that closet to A1–A3. | High | `Closets.jsx:200`, `Home.tsx:129` |
| B5 | `GET /v1/cart/<user_id>/` | `cart_views.py:71` | path | Read any user's bag. | Medium | `Cart.jsx:66`, `CartScreen.jsx:65`, `Home.tsx:108` |
| B6 | `GET /v1/closets/<user_id>/` | `closets_views.py:103` | path | Read any user's closets and their products. | Medium | `Closets.jsx:107`, `Closets.jsx:424`, `Home.tsx:143` |
| B7 | `GET /v1/liked-items/<user_id>/` | `action_views.py:191` | path | Read any user's likes. | Medium | `LikedScreen.jsx:48` |

## C. Changing other people's data

| # | Route | Code | Identity from | What anyone can do | Severity | App |
|---|---|---|---|---|---|---|
| C1 | `POST /v1/order-db/` | `order_views.py:9` | body `user_id`, `total_amount`, items, address | Create orders for any user at any total. Nothing ties the order to a verified payment. | High | store builds only (`Payment.jsx`, since removed) |
| C2 | `POST /v1/user/register_fcm` | `user_views.py:553` | body | Replace any user's push token, so their notifications go to the caller's device. | Medium | `notificationsetup.jsx:83` |
| C3 | `POST /v1/user/update_rewards` | `user_views.py:510` | body `user_id` + dwell and click figures the caller reports | Add 2 reward points to any account per call, without limit. This becomes High if points ever buy anything. | Medium | `SwipeUI.jsx:697`, `SwipeUIDiscover.jsx:626` |
| C4 | `POST /v1/address/` | `address_views.py:8` | body | Add addresses to any account. | Medium | `CartScreen.jsx:137` |
| C5 | `POST /v1/cart/add/`, `POST /v1/cart/remove/` | `cart_views.py:13`, `:56` | body | Add to or remove from any user's bag. `cart/add` also records a swipe and trains the shared model. | Medium | `Cart.jsx:12`, `Cart.jsx:39`, `LikedScreen.jsx:76`, `SwipeUI.jsx:668`, `SwipeUIDiscover.jsx:593`, `CartScreen.jsx:88` |
| C6 | `POST /v1/user/swipes` | `action_views.py:122` | body `user_id` + vectors the caller sends | Write swipes into any user's history and seen list. It also trains the shared model behind everyone's feed on vectors the caller makes up. | Medium | `SwipeUI.jsx:848`, `SwipeUIDiscover.jsx:703` |
| C7 | `POST /v1/user/calculatevector` | `recommendation_views.py:333` | body `user_id` + previous vector | Overwrite any user's preference vector, which sets their feed. | Medium | `SwipeUI.jsx:880`, `SwipeUIDiscover.jsx:730` |
| C8 | `POST /v1/closets/delete` | `closets_views.py:311` | body `closet_id` + `user_id` | Remove any member from any closet. Removing the last member deletes the closet. | Medium | `ClosetDets.jsx:299` |
| C9 | `POST /v1/closets/delete-item` | `closets_views.py:470` | body. It checks membership, but of the `user_id` the caller claims. | Remove products from any closet, given one member's id. | Medium | `ClosetDets.jsx:81` |
| C10 | `POST /v1/closets/add-item/` | `closets_views.py:160` | none (only `closet_ids`) | Add products to any closet. It records a swipe for every member and trains the shared model. **Bounded (December 2026):** one call records one swipe per member and trains once, for at most 50 closets; repeated ids used to repeat all of it. | Medium | `SelectClosetSheet.jsx:174` |
| C11 | `POST /v1/closets/create/` | `closets_views.py:72` | body | Create closets in any account. | Low | `SelectClosetSheet.jsx:141`, `NewCloset.jsx:47` |
| C12 | `POST /v1/closets/add-to-cart` | `closets_views.py:382` | body, no membership check | Copy a closet's products into any user's bag. | Low | `ClosetDets.jsx:263` |
| C13 | `POST /v1/user/mark_seen_bulk` | `user_views.py:467` | body | Hide products from any user's feed. | Low | `SwipeUIDiscover.jsx:612` |
| C14 | `POST /v1/items/getinitial` | `recommendation_views.py:109` | body `userid` | Reads that user's seen list, only to filter the feed. Nothing about the user is returned. | Low | `SwipeUI.jsx:757` |
| C15 | `POST /v1/items/discover_similar` | `recommendation_views.py:432` | body `user_id` + `closet_id` | Reads that user's seen list and any closet's products to suggest similar ones. | Low | `SwipeUIDiscover.jsx:655` |

## D. Routes that need no user but should not be public

| # | Route | Code | Problem | Severity | App |
|---|---|---|---|---|---|
| D1 | `GET /v1/items/getimage?url=` | `item_views.py:281` | The server fetches any URL it is given and returns the body. That makes it an open proxy that can reach addresses only the server can see (server-side request forgery). The app loads every product image through it, so it needs an allow-list of image hosts rather than removal. | High | `config/api.js:6` and most screens |
| D2 | `POST /v1/items/find_dups` | `recommendation_views.py:562` | Deletes "duplicate" products across the whole catalogue and rewrites every cart. | High | no |
| D3 | `POST /v1/items/create` | `item_views.py:72` | Runs the bulk product import from the server's CSV folder, which spends Shazlo's Cloudinary and embedding quotas. | High | no |
| D4 | `GET /v1/items/getall` | `item_views.py:262` | Returns the whole catalogue, with each product's 512-number embedding, in one response. It is an easy way to overload the server. | Medium | no |
| D5 | `POST /v1/seller-signup/`, `POST /v1/seller-login/` | `brand_views.py:11`, `:62` | Brand accounts get no session or token. Signup echoes the bank account number and IFSC back. Login always fails with HTTP 500 because it reads `brand.id`, which does not exist. | Medium | no (the website's form posts to a LAN address) |
| D6 | `POST /v1/order` | `razorpay_views.py:17` | Creates Razorpay orders for any amount. | Low | `CartScreen.jsx:174` |
| D7 | `/admin/` | `backend/urls.py` | The Django admin login is public. No models of ours are registered. **Limited (December 2026):** 10 attempts an hour per username (`backend/admin_login.py`), and an `Authorization: Basic` header is no longer read on any route: a wrong admin password used to get a 403 and the right one the normal answer. | Low | no |
| D8 | `/schema/`, `/docs/`, `/redoc/` | `backend/urls.py` | A public, machine-readable description of every route above. **Closed (December 2026):** served only with `DJANGO_DEBUG=true`, as are DRF's browsable pages. | Low | no |
| D9 | `GET /v1/razorpay-checkout/` | `razorpay_views.py` | The payment page took Razorpay's account key from its own link, so anyone could send a link on Shazlo's address that opened a payment window titled "Shazlo" and paid into another account. **Closed (December 2026):** the page uses the server's key and ignores the link's. The app's `payment` link, which opened this page with the sender's order and amount, is removed with its screen (`Payment.jsx`); builds already installed keep it. | Medium | store builds only |

## E. Other issues found on the way

| # | Where | Problem | Severity |
|---|---|---|---|
| E1 | `user_views.py:419` | `print(identifier, password)` writes every login's plaintext password to the Render log. | High |
| E2 | `api/utils/uploader.py:16` | `print(api_key)` writes the Cloudinary API key to the log whenever an upload runs. | Medium |
| E3 | `/v1/auth/login` | No rate limit or lockout, so passwords can be guessed without limit. | Medium |
| E4 | `requirements.txt` | Django 5.2.3 (June 2025) is far behind the current 5.2.19, and nothing updates `backend/`: Dependabot covers only `shazlo-server/`, `app/` and the GitHub Actions. | Medium |
| E5 | most views | Error responses return `str(e)`, which can expose internals even with DEBUG off. | Low |
| E6 | `auth/signup`, `auth/login` | Sign-up stored the caller's `email`, and login tried one account per identifier, email first: signing up with another person's phone number as the email stopped them signing in. **Closed (December 2026):** the email is not stored, and login checks the accounts with that phone number first, then those with that email. | High |

## Proposed fix: a signed token issued when the app first gets a user

The app already creates a user at first launch (`/v1/auth/shadow` for guests) and on
login. The server should hand back a token at those moments and require it afterwards,
instead of trusting the `user_id` the app sends.

### Server

1. **Issue a token** wherever the server hands out a user today: `/v1/auth/shadow`,
   `/v1/auth/login`, `/v1/auth/signup`, `/v1/auth/google-login` and
   `/v1/auth/complete-google-profile`. Each response gets `"token": "..."` next to
   `"user"`, and nothing else changes.
2. **Token format:** `django.core.signing.dumps({"uid": user_id, "v": token_version},
   salt="shazlo.api.v1")`. That is HMAC-signed with `SECRET_KEY` and timestamped, and it
   needs no new library and no token table. Add `token_version` (integer, default 0) to
   `User`. Bumping it on password change, account deletion or "log out everywhere" revokes
   all of that user's tokens. Accept tokens up to 90 days old (`max_age`), and add
   `POST /v1/auth/refresh` so the app can get a fresh one at each launch.
   - Guests have no other credential, so a lost token means a lost account. Rotate
     `SECRET_KEY` only through `SECRET_KEY_FALLBACKS`, which `signing` honours, or every
     guest loses their account.
   - DRF's `TokenAuthentication` and `djangorestframework-simplejwt` are both built
     around Django's own `auth.User`. This app has a separate `User` model, so a signed
     token is less work.
3. **One DRF authentication class** reads `Authorization: Bearer <token>`. It checks the
   signature, age and version, loads the `User` and sets `request.user`. Each view then uses
   `request.user.user_id` instead of `request.data["user_id"]`. Routes with `<user_id>` in the
   path keep their shape but answer 403 when the id is not the caller's, so the app's URLs do
   not change.
4. **Closets:** allow an action when the caller is a member. `add-collab` adds the caller
   only and stops returning other members' ids; the app reads only `already_member`.
5. **Admin-only routes** (B1, D2, D3, D4, D8) move behind Django staff login or come out of
   `urls.py`.

### App (`app/`)

1. `src/store/authSlice.ts` already has a `token` field that redux-persist saves; the line
   that sets it in `setlogin` is commented out. Store `response.token` there from the
   shadow, login, signup and Google responses.
2. Add one `apiFetch(path, options)` helper next to `API_BASE_URL` in `src/config/api.js`. It
   adds `Authorization: Bearer <token>` from the store, and the `fetch(`${API_BASE_URL}/v1/...`)`
   call sites move to it. On a 401 it calls `/v1/auth/refresh` once, then sends the user to
   log in.
3. Keep sending `user_id` in bodies during the transition. The server ignores it once a
   token is present.
4. Product images keep using `getimage` without a token, once D1's host allow-list is in.

The website's swipe demo (`shazlo-vendor-portal-web/app/src/api/`) gets a token from
`/v1/auth/shadow` the same way and keeps it in `localStorage`.

### Rollout

Store builds update slowly, so the server has to accept old builds for a while.

1. **Server-only fixes that need no app release (done, except the rate limit):**
   - delete the `print` calls in E1 and E2;
   - lock or remove B1, D2, D3 and D4, which nothing in the app calls (removed from
     `api/urls.py`; the views are still in the code);
   - in `google-login`, merge only into a guest: no email, phone or Google id, and still the
     generated `shadow_user_` name;
   - in `auth/signup`, refuse a `user_id` that is not such a guest. The app only calls it to
     upgrade a guest, so real accounts can no longer be overwritten. Both routes lock the
     row, so concurrent requests cannot claim the same guest twice. The name is checked
     because A4 can still clear a phone-only account's number;
   - stop returning `collaborators` from `add-collab`, and `remaining_users` from
     `closets/delete`, which listed the same ids after a join and leave;
   - give `getimage` an allow-list of image hosts (Shazlo's Cloudinary account and the store
     CDNs the catalogue uses), https only, with a size cap (`api/utils/image_proxy.py`);
   - rate-limit `/v1/auth/login`, for example with a Cloudflare rule (not done: a Cloudflare
     setting).

   These shrink A1, A2, B1, B4, D1–D4 and E1–E3 without touching the app.
2. **Server:** issue tokens and accept them. When a request has no token, fall back to the
   `user_id` as today and log the route, so the remaining old-build traffic is visible.
3. **App release** that stores and sends the token. The website updates at the same time.
4. **Existing installs** have no token. Password and Google users log in again once. A guest
   calls a one-time `POST /v1/auth/claim {user_id}`, which returns a token only if that guest
   has never been claimed and has no credential, then bumps `token_version`. Someone who
   already knows a guest's id could claim it first. That is no worse than today, and the gap
   closes for each guest at their first launch of the new build. A refused claim starts a new
   guest.
5. **Enforce:** once the fallback log is close to zero, or together with a forced-update
   prompt, reject requests without a valid token, starting with A1–A3. Google Play and the
   App Store require working in-app account deletion, so do not lock `/v1/auth/delete` for
   old builds before that point.

### Alternative: Firebase ID tokens

ADR 0009 makes Firebase Authentication the customer session for `shazlo-server`, with
anonymous Firebase users as guests. If the app adopts Firebase sign-in before this work
starts, the legacy API could verify the same Firebase ID tokens instead of issuing its own.
`google-auth`, already in `requirements.txt`, can check them with
`id_token.verify_firebase_token`. The app would then log in once for both backends. That
waits on the app's Firebase sign-in work, though, so the signed token above is the shorter
path for the live API.
