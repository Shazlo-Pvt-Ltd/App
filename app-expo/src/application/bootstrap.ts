/**
 * Composition root (ADR 0001): the one place that builds the app's services and wires the
 * callbacks infrastructure needs. Called once from the root layout.
 *
 * Requests carry the Firebase identity through `AuthPort`. The session lifecycle owns the one
 * Apollo client per identity (section 9) and builds each through the factory given here.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { ApolloClient } from '@apollo/client';
import { AppState } from 'react-native';
import { createMMKV } from 'react-native-mmkv';

import {
  createAuthPort,
  currentFirebaseUid,
  initFirebase,
  linkEmailPassword,
  linkGoogleIdToken,
  reauthenticateWithGoogleIdToken,
  reauthenticateWithPassword,
  refreshFirebaseIdToken,
  reloadEmailVerified,
  sendVerificationEmail,
  signInAnonymously,
  signInWithEmail,
  signInWithGoogleIdToken,
  signOutOfFirebase,
  unlinkPasswordProvider,
} from '../infrastructure/firebase/firebase';
import { configureGoogleSignIn, getGoogleAccount, signOutOfGoogle } from '../infrastructure/firebase/google';
import {
  createAttemptStore,
  createCheckoutCore,
  createCheckoutEngine,
  refreshAfterCheckout,
} from '../features/checkout';
import { createSwipeFlusher, createSwipeRepository, feedFilters, sendSwipeEvents } from '../features/feed';
import { createApolloClient } from '../infrastructure/graphql/client';
import type { SessionCallbacks } from '../infrastructure/graphql/links';
import { logger } from '../infrastructure/monitoring/logger';
import { whenReconnected } from '../infrastructure/network/connectivity';
import { initMonitoring } from '../infrastructure/monitoring/sentry';
import { openPrefs, type Prefs } from '../infrastructure/storage/prefs';
import { openUserDb } from '../infrastructure/storage/userDb';
import { expoUserDbPlatform } from '../infrastructure/storage/userDbPlatform';
import { env } from '../lib/env';
import { newId } from '../lib/uuid';
import { createAccountActions, type AccountActions } from '../session/accountActions';
import { runCompleteSignUp } from '../session/api/completeSignUp';
import { runStartSession } from '../session/api/startSession';
import { classifyBootFailure } from '../session/bootFailure';
import { createSessionLifecycle, type SessionLifecycle } from '../session/sessionLifecycle';
import { createSignUpActions, type SignUpActions } from '../session/signUpActions';
import { runLegacyCleanup } from './legacyCleanup';
import { flushWhenBackgrounded, flushWhenReconnected } from './backgroundFlush';
import { createCheckoutHost, type CheckoutHost } from './checkoutHost';
import { createSwipeQueueHost, type SwipeQueueHost } from './swipeQueueHost';

/**
 * The live app (react-native-mmkv 2) used MMKV's default instance, whose id is `mmkv.default`.
 * P0 spike 9 confirms MMKV 4 opens that file after an in-place update.
 */
const LEGACY_MMKV_ID = 'mmkv.default';

export interface AppServices {
  lifecycle: SessionLifecycle<ApolloClient>;
  actions: AccountActions;
  signUp: SignUpActions;
  swipeQueue: SwipeQueueHost;
  checkout: CheckoutHost;
  prefs: Prefs;
  monitoringOn: boolean;
}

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
  const auth = createAuthPort();
  // Core's refusals reach the lifecycle through these; it is assigned just below, before any request.
  const callbacks: SessionCallbacks = {
    ensureSession: () => lifecycle.ensureSession(),
    onSignedOut: (reason) => {
      if (reason === 'revoked' || reason === 'account_deleted') void lifecycle.leave(reason);
    },
  };
  const lifecycle = createSessionLifecycle<ApolloClient>({
    currentUid: currentFirebaseUid,
    signInAnonymously,
    signOut: async () => {
      await signOutOfGoogle();
      await signOutOfFirebase();
    },
    // One client per identity (section 9): it refuses to send as anyone but `uid`.
    createClient: (uid) =>
      createApolloClient({
        uri: settings.graphqlUrl,
        expectedUid: uid,
        appVersion: settings.appVersion,
        auth,
        session: callbacks,
        newRequestId: newId,
      }),
    startSession: runStartSession,
    classifyFailure: classifyBootFailure,
    // Assigned just below, before anyone can leave. Discover's filters belong to the person
    // leaving, so the next one starts without them (P5 decision D1).
    beforeLeave: () => {
      feedFilters.clearAll();
      return swipeQueue.flush();
    },
    log: logger,
  });
  // One checkout engine per identity, on its database (section 11.2).
  const checkout = createCheckoutHost({
    appState: AppState,
    onReconnect: whenReconnected,
    createEngine: (db, client) =>
      createCheckoutEngine({
        store: createAttemptStore(db),
        core: createCheckoutCore(client),
        newKey: newId,
        now: Date.now,
        setTimer: setTimeout,
        clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
        onCommitted: () => refreshAfterCheckout(client, true),
        onClosed: () => refreshAfterCheckout(client, false),
        log: logger,
      }),
  });
  const swipeQueue = createSwipeQueueHost({
    lifecycle,
    // Tier A (section 7): the build enables SQLCipher; P0 spike 4 confirms it on the device.
    openDatabase: async (uid) =>
      (
        await openUserDb(expoUserDbPlatform, uid, 'sqlcipher', (reason) =>
          logger.error('User database recreated after key loss', { reason }),
        )
      ).db,
    createRepository: createSwipeRepository,
    onDatabaseOpen: (db, client) => checkout.attach(db, client),
    createFlusher: (repository, client, onDrained) =>
      createSwipeFlusher({
        repository,
        onDrained,
        send: (events) => sendSwipeEvents(client, events),
        newBatchId: newId,
        now: Date.now,
        setTimer: setTimeout,
        clearTimer: clearTimeout,
        log: logger,
      }),
    log: logger,
  });
  flushWhenBackgrounded(AppState, swipeQueue, logger);
  flushWhenReconnected(whenReconnected, swipeQueue, logger);
  const actions = createAccountActions(lifecycle, { signInWithEmail });
  const signUp = createSignUpActions(lifecycle, {
    getGoogleAccount,
    signInWithGoogleIdToken,
    linkEmailPassword,
    linkGoogle: linkGoogleIdToken,
    unlinkPassword: unlinkPasswordProvider,
    sendVerificationEmail,
    reloadEmailVerified,
    reauthenticateWithPassword,
    reauthenticateWithGoogle: reauthenticateWithGoogleIdToken,
    refreshIdToken: refreshFirebaseIdToken,
    // The same client the person is using: the uid does not change when a guest signs up.
    completeSignUp: (input) => runCompleteSignUp(lifecycle.getSnapshot().client, input),
    log: logger,
  });
  return { lifecycle, actions, signUp, swipeQueue, checkout, prefs: openPrefs(), monitoringOn };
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
