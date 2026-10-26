# ADR 0009: Firebase Authentication is the customer session

| | |
| --- | --- |
| Status | **Proposed, built** (2026-10-25): implemented in commits `4de8b98`, `9b62b20`, `143451d`, awaiting your approval as the decision record |
| Date | 2026-10-25 |
| Supersedes | The customer-side part of [ADR 0004](0004-authentication.md) (own JWT, refresh tokens, own OTP and Google verification). The vendor and admin side of 0004 is unchanged |
| Related | [auth-firebase-design.md](../auth-firebase-design.md), `architecture.md` sections 6 and 7, `05-api-design.md` section 2 |

## Context

ADR 0004 chose to build customer authentication in Core: access and refresh tokens, guest accounts, and later phone OTP, SMS, Google verification and password reset. That choice was made while the app had users to protect and a migration to plan. Two things changed:

- **There are no real users.** The old backend holds only test accounts, so there is nothing to migrate and no legacy password path to keep.
- **The costly parts are the parts we would build next.** Phone OTP (SMS delivery, India sender rules, fraud), Google sign-in, password reset and refresh-token rotation with reuse detection are security-critical, easy to get subtly wrong, and not what makes Shazlo different.

The app already uses Firebase (`@react-native-firebase/app`, `/messaging`), `@react-native-google-signin/google-signin`, and the Firebase project `shazlo-c3712`. ADR 0004 also said switching later is "a migration, not a rewrite" and listed multi-factor and social providers as a reason to revisit.

Phone OTP also costs money: every OTP is a paid SMS (no free tier, and standard Firebase Authentication caps SMS at 3,000 a day). Google and email + password cost nothing per login, so the first release uses those and keeps phone OTP switched off.

A spike against the real project (2026-10-25, web SDK, test phone number) confirmed the behaviour this design depends on:

| Question | Result |
| --- | --- |
| Anonymous user links a phone: same uid? | Yes, the uid is unchanged |
| Provider string in the ID token | `anonymous`, then `phone` after linking; a `phone_number` claim appears |
| A second anonymous user links a phone already in use | Refused (`auth/account-exists-with-different-credential` in the web SDK) |
| Signing in with that phone on a fresh device | Returns the original uid |
| ID token lifetime | 3600 seconds |

A second spike (2026-10-26) covered email and password:

| Question | Result |
| --- | --- |
| Anonymous user links an email and password: same uid? | Yes; provider becomes `password`, `email_verified` is false |
| When does the token's `email_verified` turn true after the link is clicked? | Only after a forced token refresh; reloading the user alone leaves the token saying false |
| Does re-authenticating with the password move `auth_time`? | Yes. A forced token refresh alone does not |
| Linking an address that already has an account | Refused (`auth/email-already-in-use`); the app signs in instead |

## Options

1. **Keep building our own** (ADR 0004). Full control, but we own OTP, SMS, Google flows, reset and rotation.
2. **Hybrid:** Firebase proves identity once, Core then issues its own tokens. More control and less lock-in, but we still write and secure rotation, revocation and guest start.
3. **Firebase is the session.** The app sends the Firebase ID token on every request. Core verifies it and maps the Firebase uid to its own user.

## Decision

Option 3.

- **Sign-in methods:** guest (anonymous), Google, and email + password. **Phone OTP is off by default.** `FIREBASE_ALLOWED_PROVIDERS` is the single switch (add `phone` and enable the Phone provider in the Firebase console to turn it on; keep the provider disabled in the console until then, because anyone can call Firebase's phone endpoint directly and the console is the real lock). Core never sees a password or an OTP: Firebase stores and checks the password and sends the verification and reset emails.
- **Guests:** Firebase anonymous sign-in. Signing up links a Google, or email and password (or phone, if enabled), credential to the same Firebase user, so the uid, and therefore the Core user, does not change.
- **An email counts only once verified.** An email and password account starts unverified. `completeSignUp` refuses it with `email_not_verified` until the person clicks the link Firebase emailed, and then needs a recent sign-in: the app re-authenticates with the password right before the call (Firebase's documented pattern for sensitive actions).
- **Core keeps its own `User` table** as the source of truth for roles (`guest`, `customer`), profile, addresses, devices, consents and all authorization. A Firebase uid maps to a Core user through `social_identities` (`provider = firebase`, `subject = uid`). Roles are read from the database, never from token claims.
- **Core verifies every ID token** itself (RS256 signature against Google's published keys, `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, allowed provider) using cached keys. No `firebase-admin` is needed for verification.
- **Core no longer issues customer tokens.** Access-token JWTs, the refresh-token table, guest start, password signup and login, and Core-side Google verification are removed.
- **The verifier sits behind one small interface** so a provider swap changes one module.
- **Built for scale:** verification is in memory with cached public keys, so a request makes no call to Firebase; the Core user is found through one indexed column (`users.external_auth_id`) behind a Redis cache; a revocation floor in Redis makes deleting or blocking an account effective at once. See the design doc, sections 2 and 5.
- **Vendor and admin identities are unchanged:** separate accounts and tokens issued by the vendor-admin service (audience `vendor`).
- **Returning users on a new device** get their original account back; the new guest's data is discarded (no merge in the first release).
- **Abuse and cost controls:** phone off by default (nothing to pump while the Phone provider is disabled); App Check with Play Integrity and a billing alert; the password policy set in the console (Require mode, minimum length 8, since Firebase's default minimum is 6); and Core rate limits on session start and sign-up completion. If phone is turned on later: SMS limited to India and Firebase's SMS quotas.

## Consequences

- Much less security-critical code to write and review, and no password reset, OTP or SMS delivery to operate.
- Firebase is on the critical path for new sign-ins and token refresh. Existing ID tokens keep verifying from cached keys, so a Firebase outage stops new sessions but not requests with a still-valid token (at most one hour).
- A stolen ID token works until it expires (one hour). Instant revocation needs a call to Firebase and is reserved for sensitive operations.
- Phone numbers identify accounts. A recycled phone number signs the new owner into the old owner's account. This is an accepted, documented risk (see the design doc) with mitigations.
- No SMS cost by default: guest, Google and email + password cost nothing per login. If phone is turned on later, per-SMS billing applies in place of building our own sender.
- Email and password adds three things to watch: sign-up floods and password guessing are throttled by Firebase, not Core; pre-hijacking (creating an unverified password account with someone else's address) is prevented because Core trusts only verified emails; and the verification email, token refresh and re-authentication make sign-up a longer flow than Google.
- Account deletion must delete both the Core data and the Firebase user.
- If phone is turned on, phone numbers are stored by Google for abuse prevention, so the privacy policy and the consent text must say so.

## Revisit when

Firebase pricing, availability or compliance terms stop fitting; a second app or enterprise sign-on needs a provider with different capabilities; or the token-revocation delay becomes unacceptable.
