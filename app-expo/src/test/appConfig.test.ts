import type { ConfigContext } from 'expo/config';

import appConfig from '../../app.config';
import { parseEnv } from '../lib/env';

/** Runs app.config.ts the way a build with none of the optional variables set does. */
function configWithoutOptionalVariables() {
  const keys = ['SENTRY_DSN', 'GOOGLE_WEB_CLIENT_ID'] as const;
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

    expect(parseEnv(extra, version)).toMatchObject({ sentryDsn: null, googleWebClientId: null });
  });
});
