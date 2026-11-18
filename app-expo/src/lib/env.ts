/**
 * Build-time settings from `app.config.ts` `extra`, validated once at startup so a misbuilt
 * binary fails immediately instead of talking to the wrong server.
 */
import Constants from 'expo-constants';

export type Variant = 'development' | 'preview' | 'production';

export interface Env {
  variant: Variant;
  /** Core's origin, e.g. `https://api.shazlo.store`. */
  apiUrl: string;
  /** Core's GraphQL endpoint. */
  graphqlUrl: string;
  /** App version shown to Core in `X-App-Version`. */
  appVersion: string;
}

const VARIANTS: readonly Variant[] = ['development', 'preview', 'production'];

export function parseEnv(extra: unknown, appVersion: string | undefined): Env {
  const values = (extra ?? {}) as Record<string, unknown>;
  const variant = values.variant;
  const apiUrl = values.apiUrl;
  if (typeof variant !== 'string' || !VARIANTS.includes(variant as Variant)) {
    throw new Error(`Invalid build variant: ${String(variant)}`);
  }
  if (typeof apiUrl !== 'string' || !/^https?:\/\/[^/]+/.test(apiUrl)) {
    throw new Error('Missing or invalid apiUrl in app config');
  }
  if (variant !== 'development' && !apiUrl.startsWith('https://')) {
    throw new Error(`The ${variant} build must use https`);
  }
  const origin = apiUrl.replace(/\/+$/, '');
  return {
    variant: variant as Variant,
    apiUrl: origin,
    graphqlUrl: `${origin}/graphql`,
    appVersion: appVersion ?? '0.0.0',
  };
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= parseEnv(Constants.expoConfig?.extra, Constants.expoConfig?.version);
  return cached;
}
