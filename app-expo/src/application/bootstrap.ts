/**
 * Composition root (ADR 0001): the one place that builds the app's services and wires the
 * callbacks infrastructure needs. Called once from the root layout.
 *
 * Requests carry the Firebase identity through `AuthPort`. Signing in, and the one-client-per-
 * identity rule (section 9), arrive with the session lifecycle in P1; until then the client
 * is built once and does not pin a uid (`expectedUid: null`).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ApolloClient } from '@apollo/client';
import { createMMKV } from 'react-native-mmkv';

import { createAuthPort, initFirebase } from '../infrastructure/firebase/firebase';
import { configureGoogleSignIn } from '../infrastructure/firebase/google';
import { createApolloClient } from '../infrastructure/graphql/client';
import type { SessionCallbacks } from '../infrastructure/graphql/links';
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

/** Placeholders until the session lifecycle exists (P1). */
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
  // Debug tokens only in development builds (section 14); they are registered in the console.
  initFirebase({ appCheckProvider: settings.variant === 'development' ? 'debug' : 'playIntegrity' });
  if (settings.googleWebClientId) configureGoogleSignIn(settings.googleWebClientId);
  const client = createApolloClient({
    uri: settings.graphqlUrl,
    expectedUid: null,
    appVersion: settings.appVersion,
    auth: createAuthPort(),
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
