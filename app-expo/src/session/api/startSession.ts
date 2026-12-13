import type { ApolloClient } from '@apollo/client';

import { graphql } from '../../infrastructure/graphql/gql';
import type { Role } from '../domain/session';

const START_SESSION = graphql(`
  mutation StartSession {
    startSession {
      id
      role
    }
  }
`);

/**
 * Core creates the user row the first time it sees a Firebase uid, and answers the role it holds.
 * `skipAuthRecovery` stops a `no_account` answer to this very call from starting another one.
 */
export async function runStartSession(client: ApolloClient): Promise<Role> {
  const { data } = await client.mutate({ mutation: START_SESSION, context: { skipAuthRecovery: true } });
  if (!data) throw new Error('startSession returned no data');
  return data.startSession.role;
}
