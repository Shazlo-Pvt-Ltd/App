/**
 * Firebase Auth as far as the app uses it. Accounts live in memory; ID tokens come from the
 * stand-in identity service (shazlo-server/e2e/services.py), and Core verifies them as it does
 * Google's.
 */
import { randomBytes } from 'crypto';

import { fetchOverHttp } from './network';

interface User {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  providerData: { providerId: string }[];
  password?: string;
  /** Changes whenever the claims would, so the next token is minted anew. */
  token?: string;
}

const accounts = new Map<string, User>();
const state: { currentUser: User | null } = { currentUser: null };

/** Accounts whose verification link has been "clicked" once reload() is called. */
export const mail = { verifies: true, sent: [] as string[] };

function newUser(): User {
  return { uid: `e2e-${randomBytes(9).toString('hex')}`, email: null, emailVerified: false, providerData: [] };
}

async function mint(user: User): Promise<string> {
  const provider = user.providerData.length ? 'password' : 'anonymous';
  const answer = await fetchOverHttp(`${process.env.E2E_IDENTITY_URL}/token`, {
    method: 'POST',
    body: JSON.stringify({
      uid: user.uid,
      provider,
      ...(user.email ? { email: user.email, email_verified: user.emailVerified } : {}),
    }),
    headers: { 'content-type': 'application/json' },
  });
  return ((await answer.json()) as { token: string }).token;
}

function wrong(code: string): Error {
  return Object.assign(new Error(code), { code });
}

export const firebaseAuth = {
  getAuth: () => state,
  getIdToken: async (user: User, forceRefresh?: boolean) => {
    if (!user.token || forceRefresh) user.token = await mint(user);
    return user.token;
  },
  signInAnonymously: async () => {
    const user = newUser();
    state.currentUser = user;
    return { user };
  },
  signInWithEmailAndPassword: async (_: unknown, email: string, password: string) => {
    const user = accounts.get(email.toLowerCase());
    if (!user || user.password !== password) throw wrong('auth/invalid-credential');
    user.token = undefined;
    state.currentUser = user;
    return { user };
  },
  signInWithCredential: async () => {
    throw wrong('auth/operation-not-allowed');
  },
  signOut: async () => {
    state.currentUser = null;
  },
  linkWithCredential: async (user: User, credential: { email: string; password: string }) => {
    const email = credential.email.toLowerCase();
    if (accounts.has(email)) throw wrong('auth/email-already-in-use');
    Object.assign(user, { email, password: credential.password, providerData: [{ providerId: 'password' }] });
    user.token = undefined;
    accounts.set(email, user);
    return { user };
  },
  reauthenticateWithCredential: async (user: User, credential: { password: string }) => {
    if (user.password !== credential.password) throw wrong('auth/invalid-credential');
    return { user };
  },
  reload: async (user: User) => {
    if (user.email && mail.verifies && !user.emailVerified) {
      user.emailVerified = true;
      user.token = undefined;
    }
  },
  sendEmailVerification: async (user: User) => {
    mail.sent.push(user.email ?? '');
  },
  sendPasswordResetEmail: async (_: unknown, email: string) => {
    mail.sent.push(email);
  },
  unlink: async (user: User) => {
    user.providerData = [];
    if (user.email) accounts.delete(user.email);
    user.email = null;
    user.token = undefined;
    return user;
  },
  GoogleAuthProvider: { credential: (idToken: string) => ({ idToken }) },
  EmailAuthProvider: {
    PROVIDER_ID: 'password',
    credential: (email: string, password: string) => ({ email, password }),
  },
};
