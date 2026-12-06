/**
 * React Native Firebase bindings (ADR 0004). The only file that imports the Firebase modules;
 * everything above it sees `AuthPort` and the small identity functions below.
 *
 * The native config (`google-services.json`) is added at build time by the Firebase config
 * plugin; development and preview builds use the dev Firebase project (decision U7).
 */
import { getApp } from '@react-native-firebase/app';
import {
  type AppCheck,
  getToken as getAppCheckTokenResult,
  initializeAppCheck,
  ReactNativeFirebaseAppCheckProvider,
} from '@react-native-firebase/app-check';
import {
  getAuth,
  getIdToken,
  GoogleAuthProvider,
  signInAnonymously as firebaseSignInAnonymously,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
} from '@react-native-firebase/auth';

import type { AuthPort } from '../graphql/links';
import { createFirebaseAuthPort } from './authPort';

export interface FirebaseConfig {
  /** `debug` in development builds (register the logged token in the console), Play Integrity otherwise. */
  appCheckProvider: 'debug' | 'playIntegrity';
}

let appCheck: AppCheck | undefined;

/** Starts App Check once. Tokens refresh automatically. */
export function initFirebase(config: FirebaseConfig): void {
  if (appCheck) return;
  const provider = new ReactNativeFirebaseAppCheckProvider();
  provider.configure({ android: { provider: config.appCheckProvider } });
  appCheck = initializeAppCheck(getApp(), { provider, isTokenAutoRefreshEnabled: true });
}

export function createAuthPort(): AuthPort {
  const auth = getAuth();
  return createFirebaseAuthPort({
    currentUid: () => auth.currentUser?.uid ?? null,
    getIdToken: (forceRefresh) => {
      const user = auth.currentUser;
      if (!user) return Promise.reject(new Error('No signed-in Firebase user'));
      return getIdToken(user, forceRefresh);
    },
    getAppCheckToken: async () => {
      if (!appCheck) throw new Error('App Check not initialised');
      return (await getAppCheckTokenResult(appCheck)).token;
    },
  });
}

/** The uid signed in now, or null. */
export function currentFirebaseUid(): string | null {
  return getAuth().currentUser?.uid ?? null;
}

/** Anonymous sign-in, the start of every guest (section 9). Returns the uid. */
export async function signInAnonymously(): Promise<string> {
  return (await firebaseSignInAnonymously(getAuth())).user.uid;
}

/** Signs in with a Google ID token from `getGoogleIdToken`. Returns the uid. */
export async function signInWithGoogleIdToken(idToken: string): Promise<string> {
  return (await signInWithCredential(getAuth(), GoogleAuthProvider.credential(idToken))).user.uid;
}

/** Signs in to an existing email and password account. Returns the uid. */
export async function signInWithEmail(email: string, password: string): Promise<string> {
  return (await signInWithEmailAndPassword(getAuth(), email, password)).user.uid;
}

export async function signOutOfFirebase(): Promise<void> {
  await firebaseSignOut(getAuth());
}
