module.exports = {
  preset: 'react-native',
  // The preset covers .js, .ts and .tsx; most of this app is .jsx.
  transform: {
    ...require('react-native/jest-preset').transform,
    '^.+\\.jsx$': 'babel-jest',
  },
  // These publish ES modules, which the tests that render App.jsx import.
  transformIgnorePatterns: ['node_modules/(?!((jest-)?react-native|@react-native(-community)?|@react-navigation|react-redux)/)'],
};
