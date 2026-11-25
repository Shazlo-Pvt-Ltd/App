const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro configuration
 * https://reactnative.dev/docs/metro
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const config = {
  // babel.config.js writes SHAZLO_TEST_API_URL into the bundle. Keying the
  // cache on it means switching between the test API and production never
  // serves a file transformed for the other one.
  cacheVersion: `shazlo-test-api:${process.env.SHAZLO_TEST_API_URL || ''}`,
};

module.exports = mergeConfig(getDefaultConfig(__dirname), config);
