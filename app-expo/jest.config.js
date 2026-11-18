/** Unit and component tests (architecture section 17). */
module.exports = {
  preset: 'jest-expo',
  testPathIgnorePatterns: ['/node_modules/', '/docs/'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@apollo/client|rxjs|standard-navigation)',
  ],
  collectCoverageFrom: [
    'src/infrastructure/**/*.ts',
    'src/application/**/*.ts',
    'src/session/**/*.ts',
    'src/features/*/domain/**/*.ts',
    '!src/infrastructure/graphql/gql/**',
  ],
};
