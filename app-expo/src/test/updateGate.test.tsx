/**
 * The real app over a Core the test controls: an app older than Core's minimum shows the update
 * screen, even when its session cannot start, and an app that is new enough never does.
 */
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import { AppState, type AppStateStatus } from 'react-native';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';

const APP_DIR = join(__dirname, '..', 'app');

const mockAuth = { currentUser: null as { uid: string } | null };
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: () => mockAuth,
  getIdToken: async () => 'test-id-token',
  EmailAuthProvider: { PROVIDER_ID: 'password', credential: () => ({}) },
  signInAnonymously: async () => {
    mockAuth.currentUser = { uid: 'guest-1' };
    return { user: mockAuth.currentUser };
  },
  signOut: async () => undefined,
}));

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

const core = { minimum: '4.0.0', online: true, startSession: true };
const asked: { operationName: string; headers: Record<string, string> }[] = [];
const realFetch = global.fetch;
let appStateListeners: ((state: AppStateStatus) => void)[] = [];

jest.setTimeout(60_000);

beforeAll(() => {
  // As in routes.test.tsx: compile the app's modules outside the first test's time limit.
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
  openPrefs().setBoolean(PREF_KEYS.onboardingDone, true);
}, 300_000);

beforeEach(() => {
  Object.assign(core, { minimum: '4.0.0', online: true, startSession: true });
  mockAuth.currentUser = null;
  asked.length = 0;
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListeners.push(listener as (state: AppStateStatus) => void);
    return { remove: () => undefined } as ReturnType<typeof AppState.addEventListener>;
  });
  global.fetch = jest.fn(async (_url: unknown, init?: { body?: unknown; headers?: Record<string, string> }) => {
    if (!core.online) throw new TypeError('Network request failed');
    const { operationName } = JSON.parse(String(init?.body)) as { operationName: string };
    asked.push({ operationName, headers: init?.headers ?? {} });
    const answers: Record<string, object> = {
      MinAppVersion: { data: { publicConfig: { __typename: 'PublicConfig', minAppVersion: core.minimum } } },
      ...(core.startSession && {
        StartSession: { data: { startSession: { __typename: 'Me', id: 'u1', role: 'GUEST' } } },
      }),
    };
    return new Response(JSON.stringify(answers[operationName] ?? { errors: [{ message: 'not in this test' }] }), {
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
const gate = () => screen.queryByRole('header', { name: 'Update Shazlo' });
const checks = () => asked.filter(({ operationName }) => operationName === 'MinAppVersion');

describe('the minimum app version', () => {
  it('an app that is too old shows the update screen on launch, on any screen', async () => {
    core.minimum = '4.0.1';
    await renderRouter(APP_DIR, { initialUrl: '/stores' });
    await waitFor(() => expect(gate()).toBeTruthy());
  });

  it('asks without the person: a session that cannot start does not hide it', async () => {
    core.minimum = '99.0.0';
    core.startSession = false;
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await waitFor(() => expect(gate()).toBeTruthy());
    expect(checks()).toHaveLength(1);
    const headers = Object.keys(checks()[0]?.headers ?? {}).map((name) => name.toLowerCase());
    expect(headers).toContain('x-app-version');
    expect(headers).not.toContain('authorization');
  });

  it('an app that is new enough shows nothing and asks once', async () => {
    await renderRouter(APP_DIR, { initialUrl: '/' });
    await waitFor(() => expect(checks()).toHaveLength(1));
    await emit('background');
    await emit('active');
    expect(checks()).toHaveLength(1);
    expect(gate()).toBeNull();
  });

  it('opened offline, it finds out when it comes back with a signal', async () => {
    core.online = false;
    core.minimum = '5.0.0';
    await renderRouter(APP_DIR, { initialUrl: '/' });
    expect(await screen.findByRole('header', { name: 'You are offline' }, { timeout: 20_000 })).toBeTruthy();
    expect(gate()).toBeNull();
    core.online = true;
    await emit('active');
    await waitFor(() => expect(gate()).toBeTruthy(), { timeout: 20_000 });
  });
});

describe("Core's permanent list", () => {
  it('has the document this check sends, so an old app can always learn that it must update (ADR 0011)', () => {
    const read = (...path: string[]) =>
      JSON.parse(readFileSync(join(__dirname, ...path), 'utf8')) as Record<string, string>;
    const sent = read('..', 'infrastructure', 'graphql', 'gql', 'persisted-documents.json');
    const entries = Object.entries(sent).filter(([, text]) => text.startsWith('query MinAppVersion '));
    expect(entries).toHaveLength(1);
    const folder = ['..', '..', '..', 'shazlo-server', 'shazlo', 'api', 'persisted_documents'];
    expect(read(...folder, 'forced-update.json')).toMatchObject(Object.fromEntries(entries));
  });
});
