import type { CodegenConfig } from '@graphql-codegen/cli';
import { addTypenameSelectionDocumentTransform } from '@graphql-codegen/client-preset';

/**
 * Typed documents generated from Core's committed schema (architecture section 4).
 * Introspection is off in production, so the committed `schema.graphql` is the contract;
 * CI regenerates and fails if `src/infrastructure/graphql/gql` changes.
 *
 * It also writes `gql/persisted-documents.json`, the id and text of every operation: the list a
 * release copies into Core, whose production runs nothing else (ADR 0011).
 */
const config: CodegenConfig = {
  schema: '../shazlo-server/schema.graphql',
  documents: ['src/**/*.{ts,tsx}', '!src/infrastructure/graphql/gql/**', '!src/**/__tests__/**'],
  ignoreNoDocuments: true,
  generates: {
    'src/infrastructure/graphql/gql/': {
      preset: 'client',
      presetConfig: { persistedDocuments: { hashAlgorithm: 'sha256', mode: 'embedHashInDocument' } },
      // Core runs the listed text, so it must already ask for the __typename Apollo's cache needs.
      documentTransforms: [addTypenameSelectionDocumentTransform],
      config: {
        enumsAsTypes: true,
        useTypeImports: true,
        scalars: { UUID: 'string', DateTime: 'string', Date: 'string' },
      },
    },
  },
};

export default config;
