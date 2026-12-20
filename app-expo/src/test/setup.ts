/**
 * Jest stand-ins for native modules that cannot load outside a device. Their real behaviour
 * is checked on a phone by the P0 spikes (4: encrypted storage, 9: upgrade over the live app).
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('@react-native-community/netinfo', () =>
  jest.requireActual('@react-native-community/netinfo/jest/netinfo-mock.js'),
);

jest.mock('react-native-mmkv', () => {
  const instances = new Map<string, Map<string, unknown>>();
  return {
    createMMKV: ({ id = 'mmkv.default' }: { id?: string } = {}) => {
      const values = instances.get(id) ?? new Map<string, unknown>();
      instances.set(id, values);
      return {
        id,
        set: (key: string, value: unknown) => values.set(key, value),
        getString: (key: string) => values.get(key) as string | undefined,
        getBoolean: (key: string) => values.get(key) as boolean | undefined,
        getAllKeys: () => [...values.keys()],
        remove: (key: string) => values.delete(key),
      };
    },
  };
});

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      version: '4.0.0',
      extra: { variant: 'development', apiUrl: 'http://localhost:8000', sentryDsn: null },
    },
  },
}));

// React Native Firebase and Google sign-in are native. The adapter's logic is tested through
// `createFirebaseAuthPort`; on a device, P0 spikes 2, 3 and 8 check the real modules.
jest.mock('@react-native-firebase/app', () => ({ getApp: () => ({ name: '[DEFAULT]' }) }));
jest.mock('@react-native-firebase/app-check', () => ({
  initializeAppCheck: () => ({}),
  getToken: async () => ({ token: 'test-app-check-token' }),
  ReactNativeFirebaseAppCheckProvider: class {
    configure() {}
  },
}));
jest.mock('@react-native-firebase/auth', () => ({
  getAuth: () => ({ currentUser: null }),
  getIdToken: async () => 'test-id-token',
  GoogleAuthProvider: { credential: (idToken: string) => ({ idToken }) },
  EmailAuthProvider: {
    PROVIDER_ID: 'password',
    credential: (email: string, password: string) => ({ email, password }),
  },
  linkWithCredential: async () => ({ user: { uid: 'test-uid' } }),
  reauthenticateWithCredential: async () => ({ user: { uid: 'test-uid' } }),
  reload: async () => undefined,
  sendEmailVerification: async () => undefined,
  unlink: async () => ({ uid: 'test-uid' }),
  signInAnonymously: async () => ({ user: { uid: 'test-uid' } }),
  signInWithCredential: async () => ({ user: { uid: 'test-uid' } }),
  signInWithEmailAndPassword: async () => ({ user: { uid: 'test-uid' } }),
  signOut: async () => undefined,
}));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: () => undefined,
    hasPlayServices: async () => true,
    signIn: async () => ({ type: 'cancelled', data: null }),
    signOut: async () => null,
  },
}));

// Reanimated and Worklets run on the UI thread; under Jest their official mocks stand in.
// Spike 5 measures the real thing on the reference phone.
jest.mock('react-native-worklets', () => jest.requireActual('react-native-worklets/lib/module/mock'));
jest.mock('react-native-reanimated', () => jest.requireActual('react-native-reanimated/mock'));
