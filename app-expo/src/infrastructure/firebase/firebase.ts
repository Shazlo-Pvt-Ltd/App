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
  EmailAuthProvider,
  getAuth,
  getIdToken,
  GoogleAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  reload,
  sendEmailVerification as firebaseSendEmailVerification,
  sendPasswordResetEmail as firebaseSendPasswordResetEmail,
  signInAnonymously as firebaseSignInAnonymously,
  signInWithCredential,
  signInWithEmailAndPassword,
  signOut as firebaseSignOut,
  unlink,
} from '@react-native-firebase/auth';

import { createFirebaseAuthPort, type FirebaseAuthPort } from './authPort';
import { logger } from '../monitoring/logger';
import { describeIdToken } from './tokenClaims';

export interface FirebaseConfig {
  /**
   * `debug` in development builds (register the logged token in the console), Play Integrity
   * otherwise. An iPhone uses `debug` then too, and Apple's attestation for `playIntegrity`.
   */
  appCheckProvider: 'debug' | 'playIntegrity';
}

let appCheck: AppCheck | undefined;

/** Starts App Check once. Tokens refresh automatically. */
export function initFirebase(config: FirebaseConfig): void {
  if (appCheck) return;
  const provider = new ReactNativeFirebaseAppCheckProvider();
  provider.configure({
    android: { provider: config.appCheckProvider },
    // React Native Firebase throws at start on an iPhone without one. Release builds use App Attest,
    // or DeviceCheck on a phone that cannot attest.
    apple: { provider: config.appCheckProvider === 'debug' ? 'debug' : 'appAttestWithDeviceCheckFallback' },
  });
  appCheck = initializeAppCheck(getApp(), { provider, isTokenAutoRefreshEnabled: true });
}

export function createAuthPort(): FirebaseAuthPort {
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
    sendPasswordResetEmail: (email) => firebaseSendPasswordResetEmail(auth, email),
  });
}

/** The uid signed in now, or null. */
export function currentFirebaseUid(): string | null {
  return getAuth().currentUser?.uid ?? null;
}

/** How the signed-in user can sign in again: provider ids such as `password` and `google.com`. */
export function currentSignInMethods(): string[] {
  return getAuth().currentUser?.providerData.map((provider) => provider.providerId) ?? [];
}

/** The email of the signed-in user, or null (an anonymous guest has none). */
export function currentFirebaseEmail(): string | null {
  return getAuth().currentUser?.email ?? null;
}

/** Anonymous sign-in, the start of every guest (section 9). Returns the uid. */
export async function signInAnonymously(): Promise<string> {
  return (await firebaseSignInAnonymously(getAuth())).user.uid;
}

/** Signs in with a Google ID token from `getGoogleAccount`. Returns the uid. */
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

// Sign-up (section 9): the guest's Firebase user gets an email or Google credential, so the uid
// stays the same and everything the guest did carries over.

function signedInUser() {
  const user = getAuth().currentUser;
  if (!user) throw new Error('No signed-in Firebase user');
  return user;
}

export async function linkEmailPassword(email: string, password: string): Promise<void> {
  await linkWithCredential(signedInUser(), EmailAuthProvider.credential(email, password));
}

export async function linkGoogleIdToken(idToken: string): Promise<void> {
  await linkWithCredential(signedInUser(), GoogleAuthProvider.credential(idToken));
}

export async function unlinkPasswordProvider(): Promise<void> {
  await unlink(signedInUser(), EmailAuthProvider.PROVIDER_ID);
}

export async function sendVerificationEmail(): Promise<void> {
  await firebaseSendEmailVerification(signedInUser());
}

/** Reloads the user from Firebase, then says whether its email is verified. */
export async function reloadEmailVerified(): Promise<boolean> {
  await reload(signedInUser());
  return signedInUser().emailVerified;
}

export async function reauthenticateWithPassword(email: string, password: string): Promise<void> {
  await reauthenticateWithCredential(signedInUser(), EmailAuthProvider.credential(email, password));
}

export async function reauthenticateWithGoogleIdToken(idToken: string): Promise<void> {
  await reauthenticateWithCredential(signedInUser(), GoogleAuthProvider.credential(idToken));
}

/** Forces a fresh ID token, so a verified email and a fresh sign-in show in it. */
export async function refreshFirebaseIdToken(): Promise<void> {
  const token = await getIdToken(signedInUser(), true);
  // Says how Core will see this sign-in (provider, verified email, age), without any personal detail.
  logger.info('ID token after refresh', { ...describeIdToken(token, Math.floor(Date.now() / 1000)) });
}
