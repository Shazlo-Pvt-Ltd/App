This is a new [**React Native**](https://reactnative.dev) project, bootstrapped using [`@react-native-community/cli`](https://github.com/react-native-community/cli).

# Building a release

The key that signs the Android app for Google Play, and its two passwords, are not in the repository.

1. Put the key file at `app/android/app/my-upload-key.keystore` (git ignores it).
2. Put the passwords in your own `~/.gradle/gradle.properties` (on Windows `%USERPROFILE%\.gradle\gradle.properties`):

   ```properties
   MYAPP_UPLOAD_STORE_PASSWORD=...
   MYAPP_UPLOAD_KEY_PASSWORD=...
   ```

   On a build server, set the environment variables `ORG_GRADLE_PROJECT_MYAPP_UPLOAD_STORE_PASSWORD` and `ORG_GRADLE_PROJECT_MYAPP_UPLOAD_KEY_PASSWORD` instead.
3. In `app/android`, run `./gradlew bundleRelease`.

Without the passwords a release build stops at once and names what is missing. Debug builds need neither the key nor the passwords.

# Getting Started

> Use the Node version in [`.nvmrc`](.nvmrc) (`nvm use`). `npm ci` fails on Node 22, whose npm 10 reads `package-lock.json` differently.

> **Note**: Make sure you have completed the [Set Up Your Environment](https://reactnative.dev/docs/set-up-your-environment) guide before proceeding.

## Step 1: Start Metro

First, you will need to run **Metro**, the JavaScript build tool for React Native.

To start the Metro dev server, run the following command from the root of your React Native project:

```sh
# Using npm
npm start

# OR using Yarn
yarn start
```

## Step 2: Build and run your app

With Metro running, open a new terminal window/pane from the root of your React Native project, and use one of the following commands to build and run your Android or iOS app:

### Android

```sh
# Using npm
npm run android

# OR using Yarn
yarn android
```

### iOS

For iOS, remember to install CocoaPods dependencies (this only needs to be run on first clone or after updating native deps).

The first time you create a new project, run the Ruby bundler to install CocoaPods itself:

```sh
bundle install
```

Then, and every time you update your native dependencies, run:

```sh
bundle exec pod install
```

For more information, please visit [CocoaPods Getting Started guide](https://guides.cocoapods.org/using/getting-started.html).

```sh
# Using npm
npm run ios

# OR using Yarn
yarn ios
```

If everything is set up correctly, you should see your new app running in the Android Emulator, iOS Simulator, or your connected device.

This is one way to run your app — you can also build it directly from Android Studio or Xcode.

## Step 3: Modify your app

Now that you have successfully run the app, let's make changes!

Open `App.tsx` in your text editor of choice and make some changes. When you save, your app will automatically update and reflect these changes — this is powered by [Fast Refresh](https://reactnative.dev/docs/fast-refresh).

When you want to forcefully reload, for example to reset the state of your app, you can perform a full reload:

- **Android**: Press the <kbd>R</kbd> key twice or select **"Reload"** from the **Dev Menu**, accessed via <kbd>Ctrl</kbd> + <kbd>M</kbd> (Windows/Linux) or <kbd>Cmd ⌘</kbd> + <kbd>M</kbd> (macOS).
- **iOS**: Press <kbd>R</kbd> in iOS Simulator.

## Congratulations! :tada:

You've successfully run and modified your React Native App. :partying_face:

### Now what?

- If you want to add this new React Native code to an existing application, check out the [Integration guide](https://reactnative.dev/docs/integration-with-existing-apps).
- If you're curious to learn more about React Native, check out the [docs](https://reactnative.dev/docs/getting-started).

# CI

`.github/workflows/app-ci.yml` runs on every pull request and push to `main` that touches `app/`, and every Monday:

| Job | What it checks |
| --- | --- |
| `bundle` | the release JavaScript bundle builds for Android and iOS (`react-native bundle --dev false`); the bundles and source maps are kept as an artifact for 14 days |
| `lint-test` | ESLint may not report more errors than `MAX_ERRORS` in the workflow (a ratchet: `npm run lint` already exits 1 on `main`). Jest runs and its result is shown, but it does not fail the job yet |
| `npm-audit` | no new high or critical advisory in `package-lock.json`; the ones accepted for now, with the reason, are in `.github/scripts/npm-audit-gate.mjs` |

It does **not** build the native apps. A change to a package with native code still needs an Android and an iOS build.

Run the checks yourself, from `app/` after `npm ci`:

```sh
./node_modules/.bin/eslint . --format json --output-file /tmp/eslint.json
MAX_ERRORS=94 node ../.github/scripts/eslint-ratchet.mjs /tmp/eslint.json   # use the limit from app-ci.yml

npm audit --json --package-lock-only > /tmp/audit.json
node ../.github/scripts/npm-audit-gate.mjs < /tmp/audit.json
```

When you fix lint errors, lower `MAX_ERRORS` in `app-ci.yml` to the new count (the job prints a notice when it can be lowered). When an accepted advisory is fixed, remove its entry from the `KNOWN` list (the audit job prints a notice for entries that are no longer reported).

# Troubleshooting

If you're having issues getting the above steps to work, see the [Troubleshooting](https://reactnative.dev/docs/troubleshooting) page.

# Learn More

To learn more about React Native, take a look at the following resources:

- [React Native Website](https://reactnative.dev) - learn more about React Native.
- [Getting Started](https://reactnative.dev/docs/environment-setup) - an **overview** of React Native and how setup your environment.
- [Learn the Basics](https://reactnative.dev/docs/getting-started) - a **guided tour** of the React Native **basics**.
- [Blog](https://reactnative.dev/blog) - read the latest official React Native **Blog** posts.
- [`@facebook/react-native`](https://github.com/facebook/react-native) - the Open Source; GitHub **repository** for React Native.
