import { graphql } from '../../../infrastructure/graphql/gql';

/** Core's public fields: answers without sign-in, so it proves the phone can reach Core. */
export const DIAGNOSTICS_QUERY = graphql(`
  query Diagnostics {
    serverVersion
    publicConfig {
      signInMethods
    }
  }
`);
