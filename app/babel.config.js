// Device tests point a debug build at a test API by starting Metro with
// SHAZLO_TEST_API_URL set (see src/config/api.js and docs/device-testing.md).
// This plugin writes that value into the bundle in place of
// `process.env.SHAZLO_TEST_API_URL`; when it is not set, the value is ''.
// metro.config.js puts the same value in Metro's cache key, so changing it
// rebuilds the affected files.
const testApiUrl = process.env.SHAZLO_TEST_API_URL || '';

function inlineTestApiUrl({ types: t }) {
  return {
    name: 'shazlo-inline-test-api-url',
    visitor: {
      MemberExpression(path) {
        if (path.matchesPattern('process.env.SHAZLO_TEST_API_URL')) {
          path.replaceWith(t.stringLiteral(testApiUrl));
        }
      },
    },
  };
}

module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
            inlineTestApiUrl,
            // Reanimated's plugin has to stay last.
            'react-native-reanimated/plugin',
          ],
};
