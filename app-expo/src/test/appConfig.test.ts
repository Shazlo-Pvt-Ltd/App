import { existsSync } from 'fs';
import { resolve } from 'path';

import type { ConfigContext, ExpoConfig } from 'expo/config';

import { PLAY_PACKAGE } from '../application/UpdateGate';
import { parseEnv } from '../lib/env';
import { darkColors, lightColors } from '../ui/tokens/colors';

const VARIABLES = ['SENTRY_DSN', 'GOOGLE_WEB_CLIENT_ID', 'SHAZLO_API_URL', 'SHAZLO_CORE_PORT', 'APP_VARIANT'] as const;
type Variable = (typeof VARIABLES)[number];

/**
 * Runs app.config.ts the way a build with only `variables` set does. The file reads some
 * variables when it loads, so each run loads it afresh.
 */
function configWith(variables: Partial<Record<Variable, string>> = {}): ExpoConfig {
  const saved = VARIABLES.map((key) => process.env[key]);
  VARIABLES.forEach((key) => {
    const value = variables[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  });
  try {
    let config: ExpoConfig | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const appConfig = (require('../../app.config') as typeof import('../../app.config')).default;
      config = appConfig({ config: {} } as ConfigContext);
    });
    if (!config) throw new Error('app.config.ts returned no config');
    return config;
  } finally {
    VARIABLES.forEach((key, i) => {
      const value = saved[i];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    });
  }
}

/** Runs app.config.ts the way a build with none of the optional variables set does. */
function configWithoutOptionalVariables() {
  return configWith();
}

/** Each variant with only the variables it cannot build without (preview has no default Core). */
const BUILDS = {
  development: {},
  preview: { APP_VARIANT: 'preview', SHAZLO_API_URL: 'https://staging.example' },
  production: { APP_VARIANT: 'production' },
} satisfies Record<string, Partial<Record<Variable, string>>>;

/** Where a null sits in `value`, at any depth. */
function nullPaths(value: unknown, path: string): string[] {
  if (value === null) return [path];
  if (typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => nullPaths(child, `${path}.${key}`));
}

describe('app.config.ts extra', () => {
  it.each(Object.keys(BUILDS) as (keyof typeof BUILDS)[])('leaves unset values out instead of null (%s)', (build) => {
    // Expo copies a null in the config as an empty object ({}), which parseEnv rejects, so a
    // build without SENTRY_DSN would stop at startup.
    const extra = configWith(BUILDS[build]).extra ?? {};

    expect(nullPaths(extra, 'extra')).toEqual([]);
  });

  it('gives parseEnv a valid environment when the optional variables are unset', () => {
    const { extra, version } = configWithoutOptionalVariables();

    // A development build opened from Metro on the laptop at 10.0.0.2.
    expect(parseEnv(extra, version, '10.0.0.2:8081')).toMatchObject({
      apiUrl: 'http://10.0.0.2:8010',
      sentryDsn: null,
      googleWebClientId: null,
    });
  });
});

describe('app.config.ts for a development build', () => {
  it("sets no fixed address and gives Core's port, so the app can use the laptop's address", () => {
    const extra = configWithoutOptionalVariables().extra ?? {};
    expect(extra.apiUrl).toBeUndefined();
    expect(extra.devCorePort).toBe(8010);
  });
});

describe('app.config.ts feature flags', () => {
  it('turns mystery coins off in production', () => {
    // Core has no coin balance yet, so a store build would show 0 coins to everyone.
    const { extra, version } = configWith(BUILDS.production);

    expect(extra?.features).toEqual({ mysteryCoins: false });
    expect(parseEnv(extra, version).features.mysteryCoins).toBe(false);
  });

  it.each(['development', 'preview'] as const)('turns mystery coins on in %s', (build) => {
    const { extra, version } = configWith(BUILDS[build]);

    expect(extra?.features).toEqual({ mysteryCoins: true });
    expect(parseEnv(extra, version, '10.0.0.2:8081').features.mysteryCoins).toBe(true);
  });
});

/** A plugin's options in the config, or undefined if the plugin is not listed with options. */
function pluginOptions(config: ExpoConfig, name: string): Record<string, unknown> | undefined {
  const entry = (config.plugins ?? []).find((plugin) => Array.isArray(plugin) && plugin[0] === name);
  return Array.isArray(entry) ? (entry[1] as Record<string, unknown>) : undefined;
}

/** A path in the config (relative to the project root, as Expo reads it) that exists on disk. */
function existsInProject(path: string): boolean {
  return existsSync(resolve(__dirname, '../..', path));
}

describe('app.config.ts native look (dark mode, fonts, launch screen)', () => {
  it.each(Object.keys(BUILDS) as (keyof typeof BUILDS)[])(
    'follows the phone light or dark setting, applied on Android by expo-system-ui (%s)',
    (build) => {
      const config = configWith(BUILDS[build]);

      // 'light' would hide the phone's dark setting; without expo-system-ui Android ignores the value.
      expect(config.userInterfaceStyle).toBe('automatic');
      expect(config.plugins).toContain('expo-system-ui');
    },
  );

  it('embeds Roboto Mono, and every embedded font file exists', () => {
    const fonts = pluginOptions(configWithoutOptionalVariables(), 'expo-font')?.fonts as string[] | undefined;

    expect(fonts).toContain('./node_modules/@expo-google-fonts/roboto-mono/400Regular/RobotoMono_400Regular.ttf');
    expect((fonts ?? []).filter((font) => !existsInProject(font))).toEqual([]);
  });

  it('draws a white launch screen in light and an ink one in dark, with the wordmark 150 wide', () => {
    const splash = pluginOptions(configWithoutOptionalVariables(), 'expo-splash-screen');

    // The literal light and dark backgrounds (lightColors.background and darkColors.background).
    expect(splash).toMatchObject({
      backgroundColor: '#FFFFFF',
      imageWidth: 150,
      dark: { backgroundColor: '#0E0B09' },
    });
    // app.config.ts cannot import src, so this keeps the literals equal to the palettes.
    expect(splash?.backgroundColor).toBe(lightColors.background);
    expect((splash?.dark as { backgroundColor?: unknown } | undefined)?.backgroundColor).toBe(darkColors.background);
    const images = [splash?.image, (splash?.dark as { image?: unknown } | undefined)?.image];
    images.forEach((image) => {
      expect(typeof image).toBe('string');
      expect(existsInProject(image as string)).toBe(true);
    });
  });
});

describe('the update screen', () => {
  it("opens the store page of the production build's package", () => {
    expect(configWith(BUILDS.production).android?.package).toBe(PLAY_PACKAGE);
  });
});
