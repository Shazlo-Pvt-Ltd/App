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
  currentFirebaseEmail,
  currentFirebaseUid,
  currentSignInMethods,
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
import { createSwipeFlusher, createSwipeRepository, sendSwipeEvents } from '../features/feed';
import { createApolloClient } from '../infrastructure/graphql/client';
import { logger } from '../infrastructure/monitoring/logger';
import { initMonitoring } from '../infrastructure/monitoring/sentry';
import { openPrefs, PREF_KEYS, type Prefs } from '../infrastructure/storage/prefs';
import { destroyUserDb, openUserDb } from '../infrastructure/storage/userDb';
import { expoUserDbPlatform } from '../infrastructure/storage/userDbPlatform';
import { env } from '../lib/env';
import { newId } from '../lib/uuid';
import { createAccountActions, type AccountActions } from '../session/accountActions';
import { runAccountDelete, runAccountProbe } from '../session/api/accountDelete';
import { runHasOpenOrders } from '../session/api/openOrders';
import { runCompleteSignUp } from '../session/api/completeSignUp';
import { runMinAppVersion } from '../session/api/publicConfig';
import { runStartSession } from '../session/api/startSession';
import { classifyBootFailure } from '../session/bootFailure';
import { fetchConsentVersions } from '../session/consent';
import { createSessionLifecycle, type SessionLifecycle } from '../session/sessionLifecycle';
import { createSignUpActions, type SignUpActions } from '../session/signUpActions';
import { parseAppearancePreference, type AppearanceStore } from '../ui/theme';
import { runLegacyCleanup } from './legacyCleanup';
import { flushWhenBackgrounded } from './backgroundFlush';
import { createCheckoutHost, type CheckoutHost } from './checkoutHost';
import { restartWhenForegrounded } from './sessionRecovery';
import { createSwipeQueueHost, type SwipeQueueHost } from './swipeQueueHost';
import { checkForUpdateWhenForegrounded, createUpdateCheck, type UpdateCheck } from './updateCheck';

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
  /** Whether Core still lets this version of the app run. */
  update: UpdateCheck;
  prefs: Prefs;
  /** The Appearance choice (Light, Dark or System), kept in prefs; AppThemeProvider reads and writes it. */
  appearance: AppearanceStore;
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
  const prefs = openPrefs();
  // Typed here because each client's callbacks refer back to it.
  const lifecycle: SessionLifecycle<ApolloClient> = createSessionLifecycle<ApolloClient>({
    currentUid: currentFirebaseUid,
    signInAnonymously,
    // Every way out of an identity (sign-out, revoked, deleted) passes here.
    signOut: () => signOutOfDevice(prefs, { google: signOutOfGoogle, firebase: signOutOfFirebase }, logger),
    // One client per identity (section 9): it refuses to send as anyone but `uid`. Core's refusals
    // reach the lifecycle through its own callbacks, which name that identity, so a late refusal for
    // a deleted identity cannot sign out whoever came after it.
    createClient: (uid) =>
      createApolloClient({
        uri: settings.graphqlUrl,
        expectedUid: uid,
        appVersion: settings.appVersion,
        auth,
        session: {
          ensureSession: () => lifecycle.ensureSession(),
          onSignedOut: (reason) => {
            if (reason === 'revoked' || reason === 'account_deleted') void lifecycle.leave(reason, uid);
          },
        },
        newRequestId: newId,
        persistedQueries: settings.persistedQueries,
      }),
    startSession: runStartSession,
    classifyFailure: classifyBootFailure,
    // Assigned just below, before anyone can leave.
    beforeLeave: () => swipeQueue.flush(),
    // An identity that is gone for good (section 7): its database file and key. The lifecycle has
    // already signed it out, and signOutOfDevice dropped its remembered Discover collection then.
    // The Apollo cache is memory-only and went with its client.
    destroyUserData: async (uid) => {
      await destroyUserDb(expoUserDbPlatform, await expoUserDbPlatform.sha256Hex(uid));
    },
    log: logger,
  });
  // One checkout engine per identity, on its database (section 11.2).
  const checkout = createCheckoutHost({
    appState: AppState,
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
  restartWhenForegrounded(AppState, lifecycle);
  const actions = createAccountActions(lifecycle, {
    signInWithEmail,
    sendPasswordResetEmail: (email) => auth.sendPasswordResetEmail(email),
    deletion: {
      signInMethods: currentSignInMethods,
      currentEmail: currentFirebaseEmail,
      reauthenticateWithPassword,
      getGoogleAccount,
      reauthenticateWithGoogle: reauthenticateWithGoogleIdToken,
      refreshIdToken: refreshFirebaseIdToken,
      hasOpenOrders: runHasOpenOrders,
      accountDelete: runAccountDelete,
      probeIdentity: runAccountProbe,
      log: logger,
    },
  });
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
    consentVersions: () => fetchConsentVersions(lifecycle.getSnapshot().client),
    completeSignUp: (input) => runCompleteSignUp(lifecycle.getSnapshot().client, input),
    log: logger,
  });
  // Its own client, with no identity: an old app must hear that it is old even when its session
  // cannot start or its account is gone.
  const anonymous = createApolloClient({
    uri: settings.graphqlUrl,
    expectedUid: null,
    appVersion: settings.appVersion,
    auth: {
      currentUid: () => null,
      getIdToken: async () => null,
      refreshIdToken: async () => undefined,
      getAppCheckToken: () => auth.getAppCheckToken(),
    },
    session: { ensureSession: async () => undefined, onSignedOut: () => undefined },
    newRequestId: newId,
    persistedQueries: settings.persistedQueries,
  });
  const update = createUpdateCheck({
    installed: settings.appVersion,
    readMinimum: () => runMinAppVersion(anonymous),
    now: Date.now,
    log: logger,
  });
  checkForUpdateWhenForegrounded(AppState, update);
  return {
    lifecycle,
    actions,
    signUp,
    swipeQueue,
    checkout,
    update,
    prefs,
    appearance: appearanceStoreOver(prefs),
    monitoringOn,
  };
}

/**
 * The Appearance choice in the unencrypted prefs. A missing or unknown value reads as System. It is a
 * phone setting, not personal data, so signOutOfDevice leaves it (decision D2).
 */
export function appearanceStoreOver(prefs: Pick<Prefs, 'getString' | 'setString'>): AppearanceStore {
  return {
    read: () => parseAppearancePreference(prefs.getString(PREF_KEYS.appearance)),
    write: (preference) => prefs.setString(PREF_KEYS.appearance, preference),
  };
}

/**
 * Section 9, sign-out steps 6 and 7, for every way out of an identity: drops what the phone kept
 * for the person in the unencrypted prefs, then signs out of Google and Firebase. The last
 * Discover collection goes first: it can follow the gender the person gave. The Appearance choice
 * stays: it belongs to the phone, like the phone's own dark mode (decision D2).
 *
 * Firebase holds the identity, so its sign-out runs even when Google's fails (a phone without Play
 * services, or with outdated ones, fails it). Otherwise a deleted or revoked identity would stay
 * signed in, and every start would be refused again. Google's failure is only logged; a Firebase
 * failure is passed on.
 */
export async function signOutOfDevice(
  prefs: Pick<Prefs, 'remove'>,
  signOuts: { google: () => Promise<unknown>; firebase: () => Promise<unknown> },
  log: Pick<typeof logger, 'warn'>,
): Promise<void> {
  prefs.remove(PREF_KEYS.deckCollection);
  try {
    await signOuts.google();
  } catch (error) {
    log.warn('Google sign-out failed', { message: error instanceof Error ? error.message : 'unknown' });
  }
  await signOuts.firebase();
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
