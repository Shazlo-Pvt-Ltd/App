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

/** Spike 2: Core creates (or finds) the session row for the signed-in Firebase identity. */
export const DIAGNOSTICS_START_SESSION = graphql(`
  mutation DiagnosticsStartSession {
    startSession {
      id
      role
    }
  }
`);
