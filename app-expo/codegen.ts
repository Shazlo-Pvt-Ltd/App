import type { CodegenConfig } from '@graphql-codegen/cli';

/**
 * Typed documents generated from Core's committed schema (architecture section 4).
 * Introspection is off in production, so the committed `schema.graphql` is the contract;
 * CI regenerates and fails if `src/infrastructure/graphql/gql` changes.
 */
const config: CodegenConfig = {
  schema: '../shazlo-server/schema.graphql',
  documents: ['src/**/*.{ts,tsx}', '!src/infrastructure/graphql/gql/**', '!src/**/__tests__/**'],
  ignoreNoDocuments: true,
  generates: {
    'src/infrastructure/graphql/gql/': {
      preset: 'client',
      config: {
        enumsAsTypes: true,
        useTypeImports: true,
        scalars: { UUID: 'string', DateTime: 'string', Date: 'string' },
      },
    },
  },
};

export default config;
