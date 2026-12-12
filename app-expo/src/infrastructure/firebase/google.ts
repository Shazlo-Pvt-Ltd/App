/**
 * Google sign-in (ADR 0004). Returns only a Google ID token; Firebase turns it into a
 * credential in `firebase.ts`. The web client id is the OAuth client of type 3 in the Firebase
 * project's `google-services.json`, passed in at build time (`GOOGLE_WEB_CLIENT_ID`).
 */
import { GoogleSignin } from '@react-native-google-signin/google-signin';

import { logger } from '../monitoring/logger';

let configured = false;

export function configureGoogleSignIn(webClientId: string): void {
  GoogleSignin.configure({ webClientId });
  configured = true;
}

export interface GoogleAccount {
  idToken: string;
  /** The first name on the Google account, to suggest at sign-up; null when Google gives none. */
  givenName: string | null;
}

/** Opens Google's account picker. Null when the person cancels. */
export async function getGoogleAccount(): Promise<GoogleAccount | null> {
  if (!configured) throw new Error('Google sign-in is not configured for this build');
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  // On Android, sign-in hands back the last account used without showing the picker. Forgetting it
  // first means the person always chooses, which matters when the last try used the wrong account.
  try {
    await GoogleSignin.signOut();
  } catch (error) {
    logger.warn('Could not clear the last Google account', {
      message: error instanceof Error ? error.message : 'unknown',
    });
  }
  const response = await GoogleSignin.signIn();
  if (response.type !== 'success') return null;
  if (!response.data.idToken) throw new Error('Google returned no ID token; check the web client id');
  return { idToken: response.data.idToken, givenName: response.data.user.givenName };
}

export async function signOutOfGoogle(): Promise<void> {
  if (configured) await GoogleSignin.signOut();
}
