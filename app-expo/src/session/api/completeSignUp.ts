import type { ApolloClient } from '@apollo/client';

import { graphql } from '../../infrastructure/graphql/gql';
import type { UserGender } from '../../infrastructure/graphql/gql/graphql';

const COMPLETE_SIGN_UP = graphql(`
  mutation CompleteSignUp($input: CompleteSignUpInput!) {
    completeSignUp(input: $input) {
      id
      role
    }
  }
`);

/** What the app sends to make the customer. Core stores the year of birth, never an age. */
export interface CompleteSignUpRequest {
  firstName: string;
  /** The versions Core publishes now (`publicConfig`); any other is refused with `consent_outdated`. */
  termsVersion: string;
  privacyVersion: string;
  /** Required by Core, which refuses an implausible year and anyone under 13. */
  birthYear: number;
  /** UNSPECIFIED when the person chose none. */
  gender: UserGender;
}

/**
 * Core turns the signed-in guest into a customer. The email and phone come from the verified token,
 * never from this request. Core refuses unless the sign-in is recent and the email is verified.
 */
export async function runCompleteSignUp(client: ApolloClient, input: CompleteSignUpRequest): Promise<void> {
  await client.mutate({ mutation: COMPLETE_SIGN_UP, variables: { input } });
}
