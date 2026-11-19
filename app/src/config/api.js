// API Configuration
const PRODUCTION_API_BASE_URL = 'https://api.shazlo.store';

// Device tests (app/.maestro) point a debug build at a test copy of the API by
// starting Metro with SHAZLO_TEST_API_URL set, e.g.
//   SHAZLO_TEST_API_URL=http://localhost:8000 npx react-native start --reset-cache
// babel.config.js writes the value into this file at bundle time. Only debug
// (__DEV__) builds read it: a release build always talks to production.
// See app/docs/device-testing.md.
const TEST_API_BASE_URL = __DEV__ ? process.env.SHAZLO_TEST_API_URL || '' : '';

export const USING_TEST_API = TEST_API_BASE_URL !== '';

export const API_BASE_URL = USING_TEST_API
  ? TEST_API_BASE_URL.replace(/\/+$/, '')
  : PRODUCTION_API_BASE_URL;

// Helper function to get image URL
export const getImageUrl = (url) => {
  return `${API_BASE_URL}/v1/items/getimage?url=${encodeURIComponent(url)}`;
};
