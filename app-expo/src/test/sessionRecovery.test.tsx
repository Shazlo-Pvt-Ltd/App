/**
 * The real app (router, session, Apollo) over a phone and a Core the test controls: a session that
 * could not start heals without killing the app, and stepping back out of an email sign-up leaves
 * Sign in usable. Kept outside src/app, where every file is a route.
 */
import { act, fireEvent, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { router } from 'expo-router';
import { readdirSync, statSync } from 'fs';
import { join } from 'path';
import { AppState, type AppStateStatus } from 'react-native';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';

const APP_DIR = join(__dirname, '..', 'app');

/** Firebase answers anonymous sign-in only while there is a signal. */
let mockOnline = true;
const mockAuth = { currentUser: null as { uid: string } | null };
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: () => mockAuth,
  getIdToken: async () => 'test-id-token',
  EmailAuthProvider: { PROVIDER_ID: 'password', credential: () => ({}) },
  linkWithCredential: async () => ({ user: mockAuth.currentUser }),
  sendEmailVerification: async () => undefined,
  signInAnonymously: async () => {
    if (!mockOnline) throw Object.assign(new Error('offline'), { code: 'auth/network-request-failed' });
    mockAuth.currentUser = { uid: 'guest-1' };
    return { user: mockAuth.currentUser };
  },
}));

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

const ANSWERS: Record<string, object> = {
  StartSession: { startSession: { __typename: 'Me', id: 'u1', role: 'GUEST' } },
  ConsentVersions: {
    publicConfig: { __typename: 'PublicConfig', termsVersion: '2026-11-21', privacyVersion: '2026-11-21' },
  },
  Stores: { stores: [] },
};
/** The operations Core received while there was a signal. */
const received: string[] = [];
const realFetch = global.fetch;

jest.setTimeout(60_000);

beforeAll(() => {
  // As in routes.test.tsx: compile the app's modules outside the first test's time limit.
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
  openPrefs().setBoolean(PREF_KEYS.onboardingDone, true);
}, 300_000);

let appStateListeners: ((state: AppStateStatus) => void)[] = [];
beforeEach(() => {
  mockOnline = true;
  mockAuth.currentUser = null;
  received.length = 0;
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListeners.push(listener as (state: AppStateStatus) => void);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  global.fetch = jest.fn(async (_url: unknown, init?: { body?: unknown }) => {
    if (!mockOnline) throw new TypeError('Network request failed');
    const { operationName } = JSON.parse(String(init?.body)) as { operationName: string };
    received.push(operationName);
    const data = ANSWERS[operationName];
    return new Response(JSON.stringify(data ? { data } : { errors: [{ message: 'not in this test' }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
});
afterEach(() => {
  jest.restoreAllMocks();
  global.fetch = realFetch;
});

const emit = (state: AppStateStatus) => act(async () => appStateListeners.forEach((listener) => listener(state)));
const starts = () => received.filter((name) => name === 'StartSession').length;

describe('the app opened with no signal', () => {
  async function openOffline() {
    mockOnline = false;
    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect(await screen.findByRole('header', { name: 'You are offline' })).toBeTruthy();
    expect(screen.queryByTestId('deck-skeleton')).toBeNull();
  }

  it('says so on Discover, and Try again starts the session once there is a signal', async () => {
    await openOffline();
    mockOnline = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(starts()).toBe(1));
    await waitFor(() => expect(screen.queryByRole('header', { name: 'You are offline' })).toBeNull());
  });

  it('starts the session by itself when the app comes back to the front', async () => {
    await openOffline();
    mockOnline = true;
    await emit('background');
    expect(starts()).toBe(0);
    await emit('active');
    await waitFor(() => expect(starts()).toBe(1));
    await waitFor(() => expect(screen.queryByRole('header', { name: 'You are offline' })).toBeNull());
    // Started: coming back again asks for nothing more.
    await emit('background');
    await emit('active');
    expect(starts()).toBe(1);
  });

  it.each([
    ['/stores', 'You are offline. Stores show when you are back online.'],
    ['/liked', 'You are offline. Your liked pieces show when you are back online.'],
  ])('Try again on %s starts the session too, not only its own question', async (initialUrl, message) => {
    mockOnline = false;
    await renderRouter(APP_DIR, { initialUrl });
    // The question itself is asked four times before it gives up.
    expect(await screen.findByText(message, {}, { timeout: 20_000 })).toBeTruthy();
    mockOnline = true;
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(starts()).toBe(1));
  });
});

describe('stepping back out of an email sign-up', () => {
  it('leaves Sign in usable', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/sign-in' });
    await waitFor(() => expect(starts()).toBe(1));
    await fireEvent.press(await screen.findByRole('link', { name: 'Create an account' }));
    await screen.findByRole('header', { name: 'Create your account' });
    await fireEvent.changeText(screen.getByLabelText('First name'), 'Riya');
    await fireEvent.changeText(screen.getByLabelText('Age'), '21');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'shazlo-demo-1');
    await fireEvent.press(screen.getByRole('checkbox'));
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('header', { name: 'Check your inbox!' })).toBeTruthy();

    await act(async () => router.back());
    expect(screen).toHavePathname('/sign-up');
    await act(async () => router.back());
    expect(screen).toHavePathname('/sign-in');
    await fireEvent.changeText(screen.getByLabelText('Email'), 'asha@example.com');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'another-secret');
    expect(screen.getByRole('button', { name: 'Sign in' }).props.accessibilityState.disabled).toBe(false);
  });
});
