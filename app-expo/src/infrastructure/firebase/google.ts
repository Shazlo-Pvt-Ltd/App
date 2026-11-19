/**
 * Google sign-in (ADR 0004). Returns only a Google ID token; Firebase turns it into a
 * credential in `firebase.ts`. The web client id is the OAuth client of type 3 in the Firebase
 * project's `google-services.json`, passed in at build time (`GOOGLE_WEB_CLIENT_ID`).
 */
import { GoogleSignin } from '@react-native-google-signin/google-signin';

let configured = false;

export function configureGoogleSignIn(webClientId: string): void {
  GoogleSignin.configure({ webClientId });
  configured = true;
}

/** Opens Google's account picker. Null when the person cancels. */
export async function getGoogleIdToken(): Promise<string | null> {
  if (!configured) throw new Error('Google sign-in is not configured for this build');
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  const response = await GoogleSignin.signIn();
  if (response.type !== 'success') return null;
  if (!response.data.idToken) throw new Error('Google returned no ID token; check the web client id');
  return response.data.idToken;
}

export async function signOutOfGoogle(): Promise<void> {
  if (configured) await GoogleSignin.signOut();
}
