module.exports = {
  preset: 'react-native',
  // The preset covers .js, .ts and .tsx; most of this app is .jsx.
  transform: {
    ...require('react-native/jest-preset').transform,
    '^.+\\.jsx$': 'babel-jest',
  },
};
