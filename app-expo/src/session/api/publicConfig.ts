import type { ApolloClient } from '@apollo/client';

import { graphql } from '../../infrastructure/graphql/gql';

const PUBLISHED_VERSIONS = graphql(`
  query ConsentVersions {
    publicConfig {
      termsVersion
      privacyVersion
    }
  }
`);

/** The versions of the Terms of use and the Privacy policy that Core publishes, and accepts, right now. */
export interface ConsentVersions {
  termsVersion: string;
  privacyVersion: string;
}

/**
 * Reads the versions from Core, never from Apollo's cache: a sign-up must send the current ones, or
 * Core refuses it with `consent_outdated`.
 */
export async function runConsentVersions(client: ApolloClient): Promise<ConsentVersions> {
  const { data } = await client.query({ query: PUBLISHED_VERSIONS, fetchPolicy: 'network-only' });
  if (!data) throw new Error('publicConfig returned no data');
  const { termsVersion, privacyVersion } = data.publicConfig;
  return { termsVersion, privacyVersion };
}
