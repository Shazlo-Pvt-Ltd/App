// Layer rules from architecture section 5. A wrong import fails CI.
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

const FEATURES = [
  'account',
  'feed',
  'products',
  'liked',
  'cart',
  'addresses',
  'checkout',
  'orders',
  'closets',
  'stores',
  'diagnostics',
];

/** Each feature may not import any other feature. */
const crossFeatureZones = FEATURES.map((feature) => ({
  target: `./src/features/${feature}`,
  from: './src/features',
  except: [`./${feature}`],
  message: 'Features never import each other; compose them in a route or an application use case.',
}));

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'docs/*', 'src/infrastructure/graphql/gql/*', '.expo/*'],
  },
  {
    files: ['**/*.ts', '**/*.tsx'],
    rules: { '@typescript-eslint/no-explicit-any': 'error' },
  },
  {
    rules: {
      'no-console': 'error',
      'import/no-default-export': 'error',
      'import/no-restricted-paths': [
        'error',
        {
          zones: [
            ...crossFeatureZones,
            {
              target: './src/features',
              from: './src/application',
              message: 'Features never import the application layer.',
            },
            {
              target: './src/session',
              from: ['./src/features', './src/application', './src/app'],
              message: 'session sits below features and application.',
            },
            {
              target: './src/infrastructure',
              from: ['./src/features', './src/application', './src/session', './src/app', './src/ui'],
              message: 'infrastructure imports only infrastructure and lib; call upwards through injected callbacks.',
            },
            {
              target: ['./src/ui', './src/lib'],
              from: ['./src/features', './src/application', './src/session', './src/infrastructure', './src/app'],
              message: 'ui and lib import nothing app-specific.',
            },
            {
              target: './src/application',
              from: './src/app',
              message: 'application is never imported upwards from routes into it.',
            },
          ],
        },
      ],
    },
  },
  {
    // Pure business rules: no React, React Native, Expo or I/O (rule 7).
    files: ['src/features/*/domain/**', 'src/session/domain/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            'react',
            'react-native',
            'react-native-*',
            'expo',
            'expo-*',
            '@apollo/*',
            '@react-native-firebase/*',
          ],
        },
      ],
    },
  },
  {
    // Expo Router requires a default export from every route file, and config files use it too.
    files: ['src/app/**/*.tsx', 'app.config.ts', '*.config.js', 'codegen.ts'],
    rules: { 'import/no-default-export': 'off' },
  },
]);
