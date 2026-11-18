import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Three variants install side by side (architecture section 20). Only `production` uses the
 * live package name and the production Firebase project; development and preview use the dev
 * Firebase project (decision U7), so no production credentials ship in a test build.
 */
type Variant = 'development' | 'preview' | 'production';

const VARIANTS: Record<Variant, { name: string; androidPackage: string; apiUrl: string | undefined }> = {
  development: {
    name: 'Shazlo (dev)',
    androidPackage: 'com.shazlo.mobile.dev',
    // Core on the laptop, reached over `adb reverse tcp:8000 tcp:8000`.
    apiUrl: process.env.SHAZLO_API_URL ?? 'http://localhost:8000',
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
  if (!settings.apiUrl) {
    throw new Error(`SHAZLO_API_URL is required for the ${variant} variant`);
  }

  return {
    ...config,
    name: settings.name,
    slug: 'shazlo',
    version: '4.0.0',
    scheme: 'shazlo',
    orientation: 'portrait',
    icon: './assets/icon.png',
    userInterfaceStyle: 'light',
    android: {
      package: settings.androidPackage,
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
    },
    plugins: [
      'expo-router',
      'expo-secure-store',
      'expo-localization',
      // The brand serif from the live app, embedded at build time (no runtime loading flash).
      [
        'expo-font',
        {
          fonts: [
            './assets/fonts/STIXTwoTextRegular.ttf',
            './assets/fonts/STIXTwoText-Medium.ttf',
            './assets/fonts/STIXTwoTextBold.ttf',
            './assets/fonts/STIXTwoTextItalic.ttf',
            './assets/fonts/STIXTwoText-MediumItalic.ttf',
            './assets/fonts/STIXTwoText-BoldItalic.ttf',
          ],
        },
      ],
      // Tier A of architecture section 7: per-user databases are encrypted. P0 spike 4 proves
      // it on a device; if it fails, Tier B (decision U16) turns the snapshot off instead.
      ['expo-sqlite', { useSQLCipher: true }],
    ],
    experiments: { typedRoutes: true },
    extra: {
      variant,
      apiUrl: settings.apiUrl,
    },
  };
};
