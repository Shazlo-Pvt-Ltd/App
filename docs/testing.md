# What is tested, and what is not

One table for every surface the product ships on. Update it when a job or a platform is added.

| Surface | What runs | Where |
| --- | --- | --- |
| Core (`shazlo-server`) | Unit and integration tests, types, layer rules, schema compatibility, alert rules | `core-ci` `check` |
| | Whole customer journeys over HTTP, production settings, with the app's registered queries (`e2e/run.py`) | `core-ci` `e2e` |
| | Every admin page in Chromium, Firefox and WebKit (`e2e/browsers.py`) | `core-ci` `e2e` |
| | Production image and compose file, deploy, backup and restore | `core-ci` `image` |
| | Migrations forwards and back on data | `core-ci` `migrations` |
| | Load: feed and checkout (`loadtest/`, [results](load-test.md)) | by hand |
| New app (`app-expo`) | Jest, types, layer rules, Android JavaScript bundle | `app-expo-ci` |
| | Its screens, as a release build, against a real Core: whole customer journeys (`app-expo/e2e`) | `app-core-e2e` |
| Old app (`app`) | Jest, Android and iOS bundles, lint limit | `app-ci` |
| | Maestro flows on an Android emulator; on an iPhone simulator when asked for ([device testing](../app/docs/device-testing.md)) | `app-e2e` |
| Old backend (`backend`) | Django tests | `legacy-api-ci` |

## Not covered

- **The new app has never run on a device or emulator in CI.** A native build needs the development
  Firebase project's `google-services.json` (issue #57). The journeys above run its screens in
  Jest, so gestures, native modules and layout are untested.
- **iPhone:** the new app has no iOS build yet (#165).
- **Web:** there is no web app in this repository (#175).
- **Safari on macOS or iOS:** WebKit on Linux is the same engine, not the same browser.
- **Real services:** Razorpay, R2, FCM, SMTP and the image embedding service are stood in for.
- **A/B tests:** the product has no experiments to test.

GitHub bills macOS minutes at ten times the Linux rate, so the iPhone flows run only on request.
