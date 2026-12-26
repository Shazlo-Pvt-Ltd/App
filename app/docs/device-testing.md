# Device testing (Android and iOS)

The app's main paths are covered by [Maestro](https://maestro.dev) flows that drive a real
debug build on an Android emulator or an iPhone simulator. The flows talk to a **copy of the
legacy API with seed data**, never to `api.shazlo.store`.

| Piece | Where |
| --- | --- |
| Flows | `app/.maestro/` (one YAML file per scenario, shared steps in `subflows/`) |
| Test API (settings, seed, helper routes) | `backend/backend/backend/settings_devicetest.py`, `devicetest.py`, `urls_devicetest.py` |
| Test API start-up (Docker, CI) | `backend/backend/devicetest/` |
| CI | `.github/workflows/app-e2e.yml`, scripts in `.github/scripts/e2e/` |

## What the flows check

| Flow | Scenario |
| --- | --- |
| `guest-swipes` | First launch as a guest and the tutorial, then one swipe each way: right likes (on Liked), left passes (not on Liked), up adds to the bag (badge, Bag tab), down opens the closet sheet, which asks a guest to sign up. |
| `liked-actions` | Signed in as `liked@shazlo.test`: ✕ removes a card and it stays gone after a reload, Bag adds the piece to the bag, Closet creates "Weekend Fits" and saves the piece into it. |
| `filters` | Brand, Price, Product, Color and Location each open their pop-up, which closes by tapping outside it and again with ✕. Before the 2026-11-19 fixes, iPhone had no way out of these. |
| `buy-cash-on-delivery` | Signed in as `buyer@shazlo.test`: pick a size for both pieces in the bag, Buy, enter an address and phone, Review, Place order (cash on delivery), see the order number, and the bag is empty. The test API writes the brand's order email to a file. |
| `guest-sign-in-keeps-data` | Like and bag a piece as a guest, sign in to the existing `merge@shazlo.test`, and the like and the bag are still there. |
| `end-of-feed` | Switch to the men's feed (four seed pieces), swipe through it to "You have seen it all", then "Start swiping again" brings the pieces back. |

Every flow first calls `POST /devicetest/reseed`, which puts the test database back to the
seed data, and then launches the app with its data cleared. The flows can run in any order and
be re-run. Where text is unreliable to match, the flows use `testID`s (for example
`swipe-card`, `tab-bag`, `filter-dialog-close`, `bag-checkout`). Those props change nothing
on screen.

## How a debug build reaches the test API

`src/config/api.js` uses production unless **Metro was started with `SHAZLO_TEST_API_URL`**:

```bash
SHAZLO_TEST_API_URL=http://localhost:8000 npx react-native start --reset-cache
```

`babel.config.js` writes the value into the bundle, and only debug builds (`__DEV__`) read
it. A release build always uses production, even if the variable is set. `metro.config.js`
includes the value in Metro's cache key, so restarting Metro without the variable switches
back to production with no stale files. Debug builds with the variable set also hide
LogBox's warning toasts, which would sit over the tab bar the flows tap.

`localhost` works on both platforms. The iPhone simulator shares the Mac's network. On
Android, `adb reverse tcp:8000 tcp:8000` forwards the emulator's (or a USB phone's)
`localhost:8000` to your machine, just as React Native already does for Metro on `8081`.

## The test API

It is the legacy API (`backend/backend`) unchanged, run with
`DJANGO_SETTINGS_MODULE=backend.settings_devicetest`. Those settings:

- give every secret a dummy default, so no `.env` is needed;
- refuse a database that is not local (`DB_HOST` must be `localhost`, `127.0.0.1`, `db`, …),
  because seeding deletes every row;
- write order emails to files (`DEVICE_TEST_EMAIL_DIR`) and never send them;
- add `/devicetest/health`, `/devicetest/reseed` (POST) and `/devicetest/images/<name>.jpg`
  (generated product photos, fetched through `/v1/items/getimage` like real ones).

Seed data (`backend/backend/backend/devicetest.py`):

| | |
| --- | --- |
| Feed | 24 women's pieces `Women Look 01`–`24`, 4 men's pieces `Men Look 1`–`4` |
| `liked@shazlo.test` | likes `Liked Pick A`, `B`, `C` |
| `buyer@shazlo.test` | `Bag Pick 1` (₹1,299) and `Bag Pick 2` (₹899) in the bag, no sizes, no address; both belong to "Seed Brand" (`orders@seed-brand.test`) |
| `merge@shazlo.test` | empty |
| Password | `shazlo-device-test` for all three (test data only) |

### Start it with Docker (Windows, macOS, Linux)

Docker Desktop is enough. Python and Postgres are not needed on your machine:

```bash
docker compose -f backend/backend/devicetest/compose.yaml up --build
```

The first build takes a few minutes. The API then answers on `http://localhost:8000`, and
`http://localhost:8000/devicetest/health` shows the item count. Order emails appear in
`backend/backend/devicetest/emails/`. The container runs a copy of the code, because swipes
rewrite `model/saved_model.pkl` and `train_count.txt` (as in production), and that keeps those
files in your checkout unchanged.

### Start it without Docker (CI, or a Mac with Python 3.10 and Postgres)

```bash
python backend/backend/devicetest/requirements.py > /tmp/devicetest-requirements.txt
pip install -r /tmp/devicetest-requirements.txt
createdb shazlo_devicetest                      # DB_USER/DB_PASSWORD default to postgres/postgres
bash backend/backend/devicetest/serve.sh        # migrate, seed, serve on :8000
```

Run this way, the server rewrites the model files in your checkout. Restore them with
`git checkout -- backend/backend/model` afterwards.

## Running the flows on Windows with an Android emulator

Nothing below is installed on the team's Windows PC yet. Together it takes about 15 GB of disk
(Android Studio about 3 GB, plus the SDK, NDK and emulator image).

1. **JDK 17.** React Native 0.80 builds with JDK 17 (for example Eclipse Temurin 17). Set
   `JAVA_HOME` to it.
2. **Android Studio** (developer.android.com/studio). In *SDK Manager*, install *Android 15.0
   (API 35)* SDK Platform, *Android SDK Build-Tools 35*, *Android SDK Platform-Tools*,
   *Android Emulator* and, under SDK Tools, *NDK (Side by side)* `27.1.12297006` and *CMake*.
   Set `ANDROID_HOME` to `%LOCALAPPDATA%\Android\Sdk` and add `%ANDROID_HOME%\platform-tools`
   and `%ANDROID_HOME%\emulator` to `PATH`.
3. **Emulator.** Turn on *Windows Hypervisor Platform* (Windows Features) and restart. In
   *Device Manager*, create a *Pixel 6* with the *API 35, Google APIs, x86_64* image, the same
   as CI. Start it, and check that `adb devices` lists it.
4. **Maestro.** Download `maestro.zip` for the version in
   `.github/scripts/e2e/install-maestro.sh` from
   github.com/mobile-dev-inc/maestro/releases, unzip it, and add its `maestro\bin` to `PATH`.
   It needs Java 17 or newer.
5. **Run it.** One terminal for each long-running command (PowerShell):

   ```powershell
   # 1. Test API
   docker compose -f backend/backend/devicetest/compose.yaml up --build

   # 2. Metro, pointed at the test API (from app/)
   cd app; npm ci --ignore-scripts
   $env:SHAZLO_TEST_API_URL = "http://localhost:8000"; npx react-native start --reset-cache

   # 3. Build, install and connect the debug app (from app/)
   cd android; .\gradlew.bat installDebug -PreactNativeArchitectures=x86_64; cd ..
   adb reverse tcp:8081 tcp:8081; adb reverse tcp:8000 tcp:8000

   # 4. All flows, or one
   maestro test .maestro
   maestro test .maestro/buy-cash-on-delivery.yaml
   ```

   `maestro studio` opens an inspector that shows each element's `testID`, which helps when
   writing a flow.
6. **Back to production.** Stop Metro and start it again without `SHAZLO_TEST_API_URL`.

A USB Android phone works the same way, with USB debugging on and the same `adb reverse`
commands. Build for its ABI, for example `-PreactNativeArchitectures=arm64-v8a`.

## iOS on a Mac

```bash
cd app && npm ci --ignore-scripts && (cd ios && pod install)
SHAZLO_TEST_API_URL=http://localhost:8000 npx react-native start --reset-cache   # its own terminal
npx react-native run-ios --simulator "iPhone 16"
maestro test .maestro
```

iOS cannot be built on Windows. Use the CI job instead (below).

## CI (`app-e2e` workflow)

| Job | When | Time (billed minutes) |
| --- | --- | --- |
| Android emulator | every PR that touches `app/`, `backend/backend/` or the workflow; Run workflow → `android` or `both` | about 35–45 minutes (1×) |
| iPhone simulator | Run workflow → `ios` or `both`; a PR with the label `ios-e2e` | about 45–60 minutes (10× on macOS: 450–600 of the 2,000 free minutes a month) |

To run iOS on a PR, add the `ios-e2e` label, and remove it again once the run is done: while
the label is on, every push runs iOS again. *Run workflow* only appears once `app-e2e.yml` is
on `main`: GitHub only lets you start workflows by hand that are on the default branch. Each job uploads an artifact `app-e2e-<platform>-<sha>`
with:

- `screenshots/`: one for each `takeScreenshot` step;
- `maestro/`: Maestro's report, a screenshot at each failure and its command log;
- `video/`: the screen for the whole run, only when the run was started by hand with **video** ticked
  (the emulator has no GPU, and recording slows it down);
- `api.log`, `metro.log`, `logcat.txt` (Android) or `simulator.log` and `xcodebuild.log` (iOS);
- `emails/`: the order email the brand would have got;
- `reports/`: a JUnit report for each flow. The job summary shows them as one table.

The iOS job builds with Xcode 16.4, which React Native 0.80 supports. CocoaPods adds
`react-native-mmkv`, which is missing from `ios/Podfile.lock`, at build time and does not change
the lock in the repository. The iOS Firebase config (`GoogleService-Info.plist`) is not in
the repository, so the simulator build starts without push notifications.

## When a flow fails

- **"did not finish within 420 seconds".** Maestro has no time limit, so `run-maestro.sh` stops a
  flow that hangs. The job log then shows, under the flow's name, what Maestro was doing, how
  busy the runner and the phone were, what the phone showed and the end of the app's log; `screenshots/<flow>-hung.png` is the screen. After
  two that hang the rest are not run. On CI the emulator has two CPUs and no GPU, so an animation
  that never ends can use up the phone: Maestro then needs a minute to read one screen. A looping
  animation should stand still when `useReduceMotion()` says so (CI turns animations off).
- **Any failed step.** Under the flow's name the job log shows the end of Maestro's log, every text
  that was on the screen, and what the app wrote.
- **"Parent element not found".** The flow looks inside a view (`childOf`), and Android draws a view
  with only a `testID` beside its children. Give it `collapsable={false}`;
  `__tests__/flows.test.js` checks this.
- **"Couldn't load more pieces", or the first card never shows.** The app cannot reach the
  test API. Check `http://localhost:8000/devicetest/health`, and on Android the
  `adb reverse` for 8000.
- **Red screen "Unable to load script".** Metro is not running, or on Android the `8081`
  reverse is missing.
- **Cards with real product names.** Metro was started without `SHAZLO_TEST_API_URL`. Stop
  that build: it is talking to production.
- **A flow cannot find an element.** Run `maestro studio`, or look at the failure screenshot
  in the artifact. Text such as titles and prices comes from the seed data in
  `backend/backend/backend/devicetest.py`. Change the seed and the flows together.
