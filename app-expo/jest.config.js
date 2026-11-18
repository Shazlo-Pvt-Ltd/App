/** Unit and component tests (architecture section 17). */
module.exports = {
  preset: 'jest-expo',
  setupFiles: ['<rootDir>/src/test/setup.ts'],
  testPathIgnorePatterns: ['/node_modules/', '/docs/', '/src/test/setup.ts'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@apollo/client|rxjs|standard-navigation|@sentry/.*)',
  ],
  collectCoverageFrom: [
    'src/infrastructure/**/*.ts',
    'src/application/**/*.ts',
    'src/session/**/*.ts',
    'src/features/*/domain/**/*.ts',
    '!src/infrastructure/graphql/gql/**',
  ],
};
