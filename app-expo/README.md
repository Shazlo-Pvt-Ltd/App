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
│                    storage (per-user SQLite, MMKV prefs), monitoring (logger), firebase (P0)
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
- a diagnostics screen at `shazlo://diagnostics` (development and preview builds only) that calls
  Core's public fields: the first thing to check on a phone.

Screens not yet built show which phase builds them. Still missing from P0, because each needs an
outside input:

- React Native Firebase (needs the dev Firebase project's `google-services.json`);
- the nine device spikes (need a reference Android phone);
- the Play signing check (needs the upload keystore imported into EAS and the live versionCode).

## Build-time environment

| Variable                                            | Used for                                                                  |
| --------------------------------------------------- | ------------------------------------------------------------------------- |
| `APP_VARIANT`                                       | `development`, `preview` or `production` (set by each `eas.json` profile) |
| `SHAZLO_API_URL`                                    | Core's origin; required for `preview`, defaults otherwise                 |
| `SENTRY_DSN`                                        | turns crash reporting on                                                  |
| `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_AUTH_TOKEN` | source-map upload; without the token, uploads are skipped                 |
