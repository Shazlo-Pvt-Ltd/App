import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Three variants install side by side (architecture section 20). Only `production` uses the
 * live package name and the production Firebase project; development and preview use the dev
 * Firebase project (decision U7), so no production credentials ship in a test build.
 */
type Variant = 'development' | 'preview' | 'production';

/**
 * The EAS project @shazlo/shazlo; builds, credentials and updates belong to it. A developer who is
 * not in the shazlo Expo account can build a development variant under their own account by setting
 * EAS_OWNER and EAS_PROJECT_ID (for a new project, EAS_OWNER alone, then `eas init`). Unset, both are
 * the team's.
 */
const EAS_OWNER = process.env.EAS_OWNER || 'shazlo';
const EAS_PROJECT_ID = process.env.EAS_OWNER
  ? process.env.EAS_PROJECT_ID || undefined
  : '45067ffc-144f-4f34-968e-9a710ee0a617';
/** The website Core puts in invite and product links (Core's PUBLIC_WEB_BASE_URL). */
const WEB_HOST = 'www.shazlo.store';

/** Core's port on the laptop for development builds; 8010 because another local service holds 8000. */
const DEFAULT_DEV_CORE_PORT = 8010;

const VARIANTS: Record<Variant, { name: string; androidPackage: string; apiUrl: string | undefined }> = {
  development: {
    name: 'Shazlo (dev)',
    androidPackage: 'com.shazlo.mobile.dev',
    // Unset: the app uses the laptop address it loaded its code from (Metro's) with Core's port, so
    // a change of Wi-Fi network needs no setting (lib/env). Set it to use another Core.
    apiUrl: process.env.SHAZLO_API_URL,
  },
  preview: {
    name: 'Shazlo (preview)',
    androidPackage: 'com.shazlo.mobile.preview',
    // Staging Core; there is no default so a preview build cannot silently point anywhere else.
    apiUrl: process.env.SHAZLO_API_URL,
  },
  production: {
    name: 'Shazlo',
    androidPackage: 'com.shazlo.mobile',
    apiUrl: process.env.SHAZLO_API_URL ?? 'https://api.shazlo.store',
  },
};

/**
 * Where this build's `google-services.json` comes from. On EAS it is a file environment
 * variable (`GOOGLE_SERVICES_JSON`); locally it sits in `firebase/`, which git ignores. Only
 * prebuild reads it, and the Firebase plugin fails there with a clear message if it is missing.
 */
function googleServicesFile(variant: Variant): string {
  return process.env.GOOGLE_SERVICES_JSON ?? `./firebase/google-services.${variant}.json`;
}

function variantFromEnv(): Variant {
  const value = process.env.APP_VARIANT ?? 'development';
  if (value === 'development' || value === 'preview' || value === 'production') {
    return value;
  }
  throw new Error(`APP_VARIANT must be development, preview or production, got "${value}"`);
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const variant = variantFromEnv();
  const settings = VARIANTS[variant];
  if (!settings.apiUrl && variant !== 'development') {
    throw new Error(`SHAZLO_API_URL is required for the ${variant} variant`);
  }

  return {
    ...config,
    name: settings.name,
    slug: 'shazlo',
    owner: EAS_OWNER,
    version: '4.0.0',
    scheme: 'shazlo',
    // An OTA update can only reach a binary built from the same native code (section 20).
    runtimeVersion: { policy: 'fingerprint' },
    // EAS Update (expo-updates), so a JavaScript-only fault can be fixed without a Play release
    // (sections 13 and 20). Each build follows the channel of its eas.json profile.
    ...(EAS_PROJECT_ID ? { updates: { url: `https://u.expo.dev/${EAS_PROJECT_ID}` } } : {}),
    orientation: 'portrait',
    icon: './assets/icon.png',
    // Follows the phone's light or dark setting; the Profile Appearance choice overrides it at
    // runtime (Appearance.setColorScheme). Android applies it only through the expo-system-ui
    // plugin below. Native: it needs a new build, and the fingerprint runtimeVersion means no OTA
    // update can deliver it.
    userInterfaceStyle: 'automatic',
    android: {
      package: settings.androidPackage,
      googleServicesFile: googleServicesFile(variant),
      // Android Auto Backup could restore an encrypted database without its Keystore key
      // (architecture section 7), so backup is off.
      allowBackup: false,
      adaptiveIcon: {
        backgroundColor: '#E6F4FE',
        foregroundImage: './assets/android-icon-foreground.png',
        backgroundImage: './assets/android-icon-background.png',
        monochromeImage: './assets/android-icon-monochrome.png',
      },
      predictiveBackGestureEnabled: false,
      // App Links (P4b): closet invites (/c/) and product share links (/p/) open the app. Android
      // opens them here only once www.shazlo.store/.well-known/assetlinks.json names this
      // variant's package and signing key; until then they open the website. Native: needs a
      // new build.
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          data: [
            { scheme: 'https', host: WEB_HOST, pathPrefix: '/c/' },
            { scheme: 'https', host: WEB_HOST, pathPrefix: '/p/' },
          ],
          category: ['BROWSABLE', 'DEFAULT'],
        },
      ],
    },
    plugins: [
      'expo-router',
      // Applies userInterfaceStyle on Android (without it Android ignores the setting).
      'expo-system-ui',
      'expo-secure-store',
      'expo-localization',
      // Identity (ADR 0004): Firebase owns the credentials; App Check uses Play Integrity.
      '@react-native-firebase/app',
      '@react-native-firebase/auth',
      '@react-native-firebase/app-check',
      '@react-native-google-signin/google-signin',
      // React Native Firebase 27 ships Firebase libraries compiled with Kotlin 2.4; SDK 58's
      // default Kotlin (2.2) cannot read them, so the build fails in :react-native-firebase_auth.
      [
        'expo-build-properties',
        {
          android: {
            kotlinVersion: '2.4.0',
            // Test APKs carry only what real test phones run (a 4-ABI debug APK was 300 MB).
            // Production is an AAB: Play delivers each phone only its own ABI.
            ...(variant === 'production' ? {} : { buildArchs: ['arm64-v8a'] }),
          },
        },
      ],
      'expo-image',
      // Inter, the typeface of the design screens, embedded at build time (no runtime loading flash).
      // Only the weights the screens use.
      [
        'expo-font',
        {
          fonts: [
            './node_modules/@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf',
            './node_modules/@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf',
            './node_modules/@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf',
            './node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf',
            './node_modules/@expo-google-fonts/inter/800ExtraBold/Inter_800ExtraBold.ttf',
            // Roboto Mono for order numbers (S-34, S-35, S-36) and the version line (S-40, S-43).
            './node_modules/@expo-google-fonts/roboto-mono/400Regular/RobotoMono_400Regular.ttf',
          ],
        },
      ],
      // The launch screen (decision D4, option A): white in light and ink in dark, like the first
      // screen a returning user sees. #FFFFFF and #0E0B09 are lightColors.background and
      // darkColors.background (app.config.ts cannot import src; a test keeps them equal). The
      // amber wordmark (308x89) is 150 wide because Android 12+ draws the splash icon inside a
      // circular mask of about 192 dp, and 150 keeps its half-diagonal (about 78 dp) inside it.
      // A development build does not show every splash setting: check it on a preview build.
      [
        'expo-splash-screen',
        {
          backgroundColor: '#FFFFFF',
          image: './assets/design/logo.png',
          imageWidth: 150,
          resizeMode: 'contain',
          dark: { backgroundColor: '#0E0B09', image: './assets/design/logo.png' },
        },
      ],
      // Tier A of architecture section 7: per-user databases are encrypted. P0 spike 4 proves
      // it on a device; if it fails, Tier B (decision U16) turns the snapshot off instead.
      ['expo-sqlite', { useSQLCipher: true }],
      // Crash reporting. Source maps upload only when a build has SENTRY_AUTH_TOKEN, so builds
      // without a Sentry account still succeed (they just report unsymbolicated stacks).
      [
        '@sentry/react-native',
        {
          organization: process.env.SENTRY_ORG,
          project: process.env.SENTRY_PROJECT,
          disableAutoUpload: !process.env.SENTRY_AUTH_TOKEN,
        },
      ],
    ],
    experiments: { typedRoutes: true },
    extra: {
      variant,
      apiUrl: settings.apiUrl,
      devCorePort:
        variant === 'development' ? Number(process.env.SHAZLO_CORE_PORT ?? DEFAULT_DEV_CORE_PORT) : undefined,
      // Unset values stay undefined, never null: Expo copies a null in the config as {}, which
      // lib/env rejects at startup.
      // Public by design (it only lets a client send events); absent means reporting is off.
      sentryDsn: process.env.SENTRY_DSN,
      // Public (it names the OAuth client, it grants nothing); absent means Google sign-in is off.
      googleWebClientId: process.env.GOOGLE_WEB_CLIENT_ID,
      // Build-time feature flags, always plain booleans. Mystery coins (the top bar's coins pill
      // and its sheet) are on in development and preview and off in production: Core has no
      // coin balance yet, so the pill would read 0 for everyone.
      features: { mysteryCoins: variant !== 'production' },
      ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}),
    },
  };
};
