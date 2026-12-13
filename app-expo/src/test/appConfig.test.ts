import type { ConfigContext } from 'expo/config';

import appConfig from '../../app.config';
import { parseEnv } from '../lib/env';

/** Runs app.config.ts the way a build with none of the optional variables set does. */
function configWithoutOptionalVariables() {
  const keys = ['SENTRY_DSN', 'GOOGLE_WEB_CLIENT_ID', 'SHAZLO_API_URL', 'SHAZLO_CORE_PORT', 'APP_VARIANT'] as const;
  const saved = keys.map((key) => process.env[key]);
  keys.forEach((key) => delete process.env[key]);
  try {
    return appConfig({ config: {} } as ConfigContext);
  } finally {
    keys.forEach((key, i) => {
      if (saved[i] !== undefined) process.env[key] = saved[i];
    });
  }
}

describe('app.config.ts extra', () => {
  it('leaves unset values out instead of null', () => {
    // Expo copies a null in the config as an empty object ({}), which parseEnv rejects, so a
    // build without SENTRY_DSN would stop at startup.
    const extra = configWithoutOptionalVariables().extra ?? {};

    const nulls = Object.entries(extra).filter(([, value]) => value === null);

    expect(nulls).toEqual([]);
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
