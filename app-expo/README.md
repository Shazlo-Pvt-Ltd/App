# Shazlo app (`app-expo/`)

The Android app that replaces the live React Native app (`../app/`). It talks only to Core
(`../shazlo-server/`). The frozen design is in [`docs/architecture.md`](docs/architecture.md), and
the decisions behind it are in [`docs/adr/`](docs/adr/). Read both before changing structure.

Expo SDK 58 · React Native 0.88 · TypeScript (strict) · Expo Router · Apollo Client 4 · expo-sqlite
(SQLCipher) · MMKV. The app runs as an EAS **development build**, never in Expo Go.

## Commands

Run these from this folder. They need Node 22.13 or later; Node 26 is what the team uses now.

```bash
npm install
npm run typecheck      # tsc --noEmit
npm run lint           # ESLint, including the layer rules below
npm run format         # Prettier check
npm test               # Jest
npm run codegen        # regenerate typed GraphQL from ../shazlo-server/schema.graphql
npm run doctor         # expo-doctor
```

Before a pull request, all six must pass. Add packages with `npx expo install <name>`, never with
plain `npm install`, so versions match the SDK.

## End to end against Core

`e2e/` mounts the whole app as a release build (registered queries, `https`) in Jest and drives it by its screens against a real Core: first launch, guest swipes, sign-up, bag, cash on delivery, cancel and return, closets and invites, filters, addresses, sign-out and account deletion. Firebase, secure storage and SQLite are stood in for; requests, Core, its database and worker are real. Core must have no refusal for the app (other than `no_account`, which the app answers by starting the session) and no error in its logs, and the app logs no error.

It needs Core's Postgres and Redis, so it is not part of `npm test`:

```sh
cd ../shazlo-server && DATABASE_URL=postgres://… REDIS_URL=redis://localhost:6379 uv run python -m e2e.app
```

It is not a device test: gestures, native modules, layout and the two platforms' own behaviour still need a phone or emulator.

## Structure

```
src/
├─ app/              Routes only (Expo Router). Every file here is a screen or a layout, so no
│                    components, tests or helpers live here. A route file imports one screen
│                    from a feature.
├─ application/      bootstrap, lifecycle, legacyCleanup, and the three cross-feature use cases
│                    (recordSwipe, completeCheckout, upgradeGuestAccount; ADR 0001)
├─ session/          session state machine and useSession (P1)
├─ features/<name>/  account, feed, products, liked, cart, addresses, checkout, orders
│   ├─ index.ts      the feature's only public API
│   ├─ screens/      one screen per route
│   ├─ components/   UI used only by this feature              ┐
│   ├─ hooks/        Apollo hooks and cache updates            │ created when the
│   ├─ api/          GraphQL documents                         │ first file lands;
│   ├─ domain/       pure rules: no React, React Native or I/O │ no empty folders
│   └─ __tests__/                                              ┘
├─ infrastructure/   graphql (client, link chain, errors, retry policies, generated gql/),
│                    storage (per-user SQLite, MMKV prefs), monitoring (logger, Sentry),
│                    firebase (AuthPort, App Check, Google sign-in)
├─ ui/               design system: tokens, primitives (Text, Screen, Button), patterns
├─ lib/              env, money, uuid, backoff, i18n
└─ test/             tests that span the app (the route tree)
```

## Rules that CI enforces

- **Layers:** `app → application → features → session → infrastructure → lib`, with `ui` as a
  leaf. Features never import each other or `application`. Infrastructure never imports upwards;
  it is given callbacks instead.
- **Pure domain code:** `features/*/domain/` and `session/domain/` import no React, React Native,
  Expo, Apollo or Firebase.
- **Retry policies:** every GraphQL mutation needs an entry in
  `infrastructure/graphql/operationPolicies.ts`, which says whether it is safe to resend.
- **No `console`:** use `infrastructure/monitoring/logger`, which scrubs personal data.
- **No `any`.**
- **Named exports only,** except in route files.
- **Text and colour:** user-facing text comes from i18n keys (`lib/i18n/en.json`). Colours and type
  come only from `ui/tokens`.
- **Money:** amounts are integer paise from Core, formatted only by `lib/money`.

## Status

The P0 foundation is in place:

- the link chain, error decoding and retry policies;
- the per-user encrypted store and the preferences store;
- the legacy cleanup;
- the full MVP route tree, with design tokens and i18n;
- Sentry (off until a build has `SENTRY_DSN`; personal data scrubbed);
- CI (`.github/workflows/app-ci.yml`) and EAS build profiles (`eas.json`);
- EAS Update (`expo-updates`): preview and production builds check their `eas.json` channel on
  launch and apply a new update on the next launch. The runtime version is a fingerprint of the
  native code, so an update reaches only binaries it is compatible with. Development builds load
  JavaScript from Metro instead;
- React Native Firebase: requests carry the Firebase ID token and an App Check token (Play
  Integrity; the debug provider in development builds). Concurrent `expired` refreshes share one
  refresh, and App Check never holds a request up for more than 3 s;
- Reanimated 4, Gesture Handler 3 and `expo-image` for the swipe deck;
- a diagnostics screen at `shazlo://diagnostics` (development and preview builds only). It calls
  Core's public fields, then runs device spikes 2, 3, 4, 5, 7 and 8 one button at a time.

Screens not yet built show which phase builds them. Still missing from P0, because each needs an
outside input:

- a native build: it needs the dev Firebase project's `google-services.json` (decision U7);
  prebuild stops with a clear error without it;
- running the device spikes (needs the reference Android phone, U8). Spikes 1 (the build), 6
  (Play upload) and 9 (install over the live app) are done by hand;
- the Play signing check (needs the upload keystore imported into EAS and the live versionCode).

Running the device spikes, once a development build is on the phone and it can reach a Core
started with `FIREBASE_PROJECT_ID=shazlo-dev` and listening on all networks (`--host 0.0.0.0 --port 8010`;
the development build finds it at the laptop address it loaded its code from, see `SHAZLO_API_URL`): open
`shazlo://diagnostics`, press **Run** on each row and note the result.

- Run spike 4 first: it decides storage Tier A or B (architecture section 7). Its snapshot check
  spans two launches: run step 1, force-stop the app
  (`adb shell am force-stop com.shazlo.mobile.dev`), reopen it, then run step 2.
- Spike 2's email row signs in to a test user added in the dev Firebase console
  (Authentication → Users). Type its email and password on the phone.
- Spike 3 in a development build uses the App Check debug provider: first register the debug
  secret the Firebase SDK prints to logcat (tag `DebugAppCheckProvider`) in the dev Firebase
  console (App Check → Apps → Manage debug tokens). Play Integrity is used only by preview and
  production builds, and by default App Check accepts it only from an install Play recognises,
  so that half is checked on the build from Play's internal track (spike 6).
- For spike 5, record a Perfetto trace while flinging the card 50 times.

## Build-time environment

| Variable                                            | Used for                                                                                                                                |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `APP_VARIANT`                                       | `development`, `preview` or `production` (set by each `eas.json` profile)                                                               |
| `SHAZLO_API_URL`                                    | Core's origin; required for `preview`. Unset in `development`: Metro's laptop address with `SHAZLO_CORE_PORT` (default 8010)            |
| `SHAZLO_CORE_PORT`                                  | Core's port on the laptop for `development` when `SHAZLO_API_URL` is unset (default 8010)                                               |
| `SENTRY_DSN`                                        | turns crash reporting on                                                                                                                |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | source-map upload; without the token, uploads are skipped                                                                               |
| `GOOGLE_SERVICES_JSON`                              | path to the Firebase config (an EAS file variable); locally it defaults to `firebase/google-services.<variant>.json`, which git ignores |
| `GOOGLE_WEB_CLIENT_ID`                              | the OAuth web client (type 3 in `google-services.json`); without it Google sign-in is off                                               |
