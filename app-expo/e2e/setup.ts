/**
 * What differs from a phone when the app runs against a real Core under Jest: how a request
 * leaves (Node's http), who signs people in (the stand-in identity, tokens Core verifies for
 * real) and where the per-user database and keys live (node:sqlite, a map).
 */
import { fetchOverHttp } from './network';

process.env.EXPO_OS ??= 'android';
global.fetch = fetchOverHttp;

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      version: '4.0.0',
      // A release build: https, and registered query ids instead of query text.
      extra: { variant: 'production', apiUrl: 'https://core.e2e', sentryDsn: null },
    },
  },
}));

jest.mock(
  '@react-native-firebase/auth',
  () => jest.requireActual<typeof import('./firebaseAuth')>('./firebaseAuth').firebaseAuth,
);

jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual<typeof import('crypto')>('crypto');
  return {
    randomUUID: () => crypto.randomUUID(),
  };
});

jest.mock('../src/infrastructure/storage/userDbPlatform', () => {
  const { mkdtempSync } = jest.requireActual<typeof import('fs')>('fs');
  const { tmpdir } = jest.requireActual<typeof import('os')>('os');
  const { join } = jest.requireActual<typeof import('path')>('path');
  const { fakeUserDbPlatform } = jest.requireActual<typeof import('../src/test/fakeUserDbPlatform')>(
    '../src/test/fakeUserDbPlatform',
  );
  return { expoUserDbPlatform: fakeUserDbPlatform(mkdtempSync(join(tmpdir(), 'app-e2e-'))).platform };
});
