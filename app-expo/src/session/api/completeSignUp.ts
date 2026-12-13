import type { ApolloClient } from '@apollo/client';

import { graphql } from '../../infrastructure/graphql/gql';

const COMPLETE_SIGN_UP = graphql(`
  mutation CompleteSignUp($input: CompleteSignUpInput!) {
    completeSignUp(input: $input) {
      id
      role
    }
  }
`);

/**
 * Core turns the signed-in guest into a customer. The email and phone come from the verified token,
 * never from this request. Core refuses unless the sign-in is recent and the email is verified.
 */
export async function runCompleteSignUp(
  client: ApolloClient,
  input: { firstName: string; termsVersion: string; privacyVersion: string },
): Promise<void> {
  await client.mutate({ mutation: COMPLETE_SIGN_UP, variables: { input } });
}
