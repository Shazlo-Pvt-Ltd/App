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
  /** Sentry DSN, or null when crash reporting is off for this build. */
  sentryDsn: string | null;
  /** Google OAuth web client id for Google sign-in, or null when this build has none. */
  googleWebClientId: string | null;
  /**
   * Whether requests carry a document's id instead of its text (ADR 0011). Preview and production
   * talk to a Core that runs only listed ids. A development Core runs text and has no list.
   */
  persistedQueries: boolean;
  /** Build-time feature flags. A build whose config has none turns every feature off. */
  features: Features;
}

export interface Features {
  /** The top bar's Mystery coins pill and its sheet (on in development and preview builds). */
  mysteryCoins: boolean;
}

const VARIANTS: readonly Variant[] = ['development', 'preview', 'production'];
const MAX_PORT = 65535;
/** What `appVersion` is when the build does not say. */
export const UNKNOWN_APP_VERSION = '0.0.0';

/**
 * A development build with no Core address set uses the laptop's address as the phone reaches it:
 * the host it loaded its code from (Metro, `hostUri`), with Core's port. So switching Wi-Fi
 * networks needs no setting. Preview and production builds never guess.
 */
function devApiUrl(hostUri: string | undefined, devCorePort: unknown): string {
  const port = Number(devCorePort);
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new Error(`Invalid Core port in app config: ${String(devCorePort)}`);
  }
  const host = hostUri?.split(':')[0];
  if (!host) {
    throw new Error('No Core address: set SHAZLO_API_URL, or open the app from Metro so it can use the laptop address');
  }
  return `http://${host}:${port}`;
}

/**
 * No features in the config means all off. Features that are there must be plain booleans: a
 * null in the config reaches the app as {}, and that should stop a misbuilt binary at startup,
 * not quietly turn a feature off.
 */
function parseFeatures(features: unknown): Features {
  if (features === undefined || features === null) {
    return { mysteryCoins: false };
  }
  const { mysteryCoins } = features as Record<string, unknown>;
  if (typeof mysteryCoins !== 'boolean') {
    throw new Error('Invalid features in app config');
  }
  return { mysteryCoins };
}

/** `hostUri` is Metro's address as the phone reached it, present in development builds only. */
export function parseEnv(extra: unknown, appVersion: string | undefined, hostUri?: string): Env {
  const values = (extra ?? {}) as Record<string, unknown>;
  const variant = values.variant;
  if (typeof variant !== 'string' || !VARIANTS.includes(variant as Variant)) {
    throw new Error(`Invalid build variant: ${String(variant)}`);
  }
  const apiUrl =
    values.apiUrl === undefined && variant === 'development' ? devApiUrl(hostUri, values.devCorePort) : values.apiUrl;
  if (typeof apiUrl !== 'string' || !/^https?:\/\/[^/]+/.test(apiUrl)) {
    throw new Error('Missing or invalid apiUrl in app config');
  }
  if (variant !== 'development' && !apiUrl.startsWith('https://')) {
    throw new Error(`The ${variant} build must use https`);
  }
  const sentryDsn = values.sentryDsn;
  if (
    sentryDsn !== undefined &&
    sentryDsn !== null &&
    (typeof sentryDsn !== 'string' || !sentryDsn.startsWith('https://'))
  ) {
    throw new Error('Invalid sentryDsn in app config');
  }
  const googleWebClientId = values.googleWebClientId;
  if (
    googleWebClientId !== undefined &&
    googleWebClientId !== null &&
    (typeof googleWebClientId !== 'string' || !googleWebClientId.endsWith('.apps.googleusercontent.com'))
  ) {
    throw new Error('Invalid googleWebClientId in app config');
  }
  const features = parseFeatures(values.features);
  const origin = apiUrl.replace(/\/+$/, '');
  return {
    variant: variant as Variant,
    apiUrl: origin,
    graphqlUrl: `${origin}/graphql`,
    appVersion: appVersion ?? UNKNOWN_APP_VERSION,
    sentryDsn: typeof sentryDsn === 'string' ? sentryDsn : null,
    googleWebClientId: typeof googleWebClientId === 'string' ? googleWebClientId : null,
    persistedQueries: variant !== 'development',
    features,
  };
}

let cached: Env | undefined;

export function env(): Env {
  cached ??= parseEnv(Constants.expoConfig?.extra, Constants.expoConfig?.version, Constants.expoConfig?.hostUri);
  return cached;
}
