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

/**
 * Only the theme reads the static palettes. Everything else reads colours through useColors(), makeStyles() or
 * useWashes() from ui, so they follow the Light / Dark / System choice (docs/architecture.md section 5). The
 * regex matches imports of the ui barrel, the tokens folder, or its colors and washes files.
 */
const STATIC_PALETTES = {
  regex: '(^|/)(ui|tokens)(/(index|colors|washes))?$|^\\.{1,2}/(colors|washes)$',
  importNames: [
    'lightColors',
    'darkColors',
    'palettes',
    'lightWashes',
    'darkWashes',
    'washPalettes',
    'colors',
    'washes',
  ],
  message: 'Read colours through useColors(), makeStyles() or useWashes() from ui, so they follow the theme (Phase C).',
};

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
    // Only src/ui/tokens and src/ui/theme read the static palettes; tests may, to pin values.
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/ui/tokens/**', 'src/ui/theme/**', 'src/**/__tests__/**', 'src/test/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [STATIC_PALETTES] }] },
  },
  {
    // Pure business rules: no React, React Native, Expo or I/O (rule 7).
    files: ['src/features/*/domain/**', 'src/session/domain/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          // Flat config replaces this rule's options for these files, and the schema does not mix string and
          // object patterns, so the domain list is an object pattern and the palette guard is repeated.
          patterns: [
            {
              group: [
                'react',
                'react-native',
                'react-native-*',
                'expo',
                'expo-*',
                '@apollo/*',
                '@react-native-firebase/*',
              ],
              message: 'Pure business rules: no React, React Native, Expo or I/O (rule 7).',
            },
            STATIC_PALETTES,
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
