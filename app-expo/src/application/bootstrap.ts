/**
 * Composition root (ADR 0001): the one place that builds the app's services and wires the
 * callbacks infrastructure needs. Called once from the root layout.
 *
 * Until React Native Firebase is added (P0, needs the dev Firebase project, decision U7) the
 * client runs with no identity: it can call Core's public fields (`serverVersion`,
 * `publicConfig`, `serviceability`) and nothing else.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ApolloClient } from '@apollo/client';
import { createMMKV } from 'react-native-mmkv';

import { createApolloClient } from '../infrastructure/graphql/client';
import type { AuthPort, SessionCallbacks } from '../infrastructure/graphql/links';
import { logger } from '../infrastructure/monitoring/logger';
import { initMonitoring } from '../infrastructure/monitoring/sentry';
import { openPrefs, type Prefs } from '../infrastructure/storage/prefs';
import { env } from '../lib/env';
import { newId } from '../lib/uuid';
import { runLegacyCleanup } from './legacyCleanup';

/**
 * The live app (react-native-mmkv 2) used MMKV's default instance, whose id is `mmkv.default`.
 * P0 spike 9 confirms MMKV 4 opens that file after an in-place update.
 */
const LEGACY_MMKV_ID = 'mmkv.default';

export interface AppServices {
  client: ApolloClient;
  prefs: Prefs;
  monitoringOn: boolean;
}

/** No signed-in identity yet: requests go out without a token. Replaced by the Firebase adapter. */
const noIdentity: AuthPort = {
  currentUid: () => null,
  getIdToken: async () => null,
  refreshIdToken: async () => undefined,
  getAppCheckToken: async () => null,
};

/** Placeholders until the session coordinator exists (P1); Core cannot send these without a token. */
const noSession: SessionCallbacks = {
  ensureSession: async () => {
    logger.warn('Core asked for a session before sign-in exists');
  },
  onSignedOut: (reason) => {
    logger.warn('Core refused the identity before sign-in exists', { reason });
  },
};

export function createAppServices(): AppServices {
  const settings = env();
  const monitoringOn = initMonitoring({
    dsn: settings.sentryDsn,
    environment: settings.variant,
    release: settings.appVersion,
  });
  const client = createApolloClient({
    uri: settings.graphqlUrl,
    expectedUid: null,
    appVersion: settings.appVersion,
    auth: noIdentity,
    session: noSession,
    newRequestId: newId,
  });
  return { client, prefs: openPrefs(), monitoringOn };
}

/** Runs once per device, before any sign-in (section 13). Failures are reported, never fatal. */
export async function runStartupTasks(services: AppServices): Promise<void> {
  try {
    const result = await runLegacyCleanup(services.prefs, AsyncStorage, createMMKV({ id: LEGACY_MMKV_ID }));
    if (result.ran) logger.info('Legacy cleanup finished', { foundLegacyData: result.foundLegacyData });
  } catch (error) {
    logger.error('Legacy cleanup failed', { message: error instanceof Error ? error.message : 'unknown' });
  }
}
