/** Unit and component tests (architecture section 17). */
module.exports = {
  preset: 'jest-expo',
  // Reanimated 4 and Worklets resolve their web (JavaScript) builds under Jest.
  resolver: 'react-native-reanimated/jest/resolver',
  setupFiles: [
    'react-native-gesture-handler/jestSetup',
    '@shopify/flash-list/jestSetup',
    '<rootDir>/src/test/setup.ts',
  ],
  // Half the cores. Jest's default (all but one) runs 15 workers of the Expo tree on a 16-thread
  // laptop, which starves each worker: suites then take minutes and the first render of a screen,
  // or a mock answer due in 20 to 50 ms, lands after a check made in time. Half runs the whole suite
  // about four times faster. CI runners have 2 to 4 cores, so this changes little there.
  maxWorkers: '50%',
  // A suite's first test also pays for the first render of its screen (Reanimated, gesture handler,
  // the card), which on a busy machine passes Jest's default 5 s with nothing wrong. A test that
  // truly hangs still fails.
  testTimeout: 20_000,
  testPathIgnorePatterns: ['/node_modules/', '/docs/', '/src/test/setup.ts'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@apollo/client|rxjs|standard-navigation|@sentry/.*|@shopify/flash-list)',
  ],
  collectCoverageFrom: [
    'src/infrastructure/**/*.ts',
    'src/application/**/*.ts',
    'src/session/**/*.ts',
    'src/features/*/domain/**/*.ts',
    '!src/infrastructure/graphql/gql/**',
  ],
};
