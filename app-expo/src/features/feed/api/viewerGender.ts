import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { ViewerGenderQuery } from '../../../infrastructure/graphql/gql/graphql';

/** The gender given at sign-up, which sets the collection Discover opens on. */
const VIEWER_GENDER = graphql(`
  query ViewerGender {
    me {
      id
      gender
    }
  }
`);

export type ViewerGender = ViewerGenderQuery['me']['gender'];

/**
 * The signed-in customer's gender, asked once when they sign in. `cache-first`: it is set at
 * sign-up and does not change while the app runs. Failures are rethrown as AppError.
 */
export async function fetchViewerGender(client: ApolloClient): Promise<ViewerGender> {
  const { data } = await client.query({ query: VIEWER_GENDER, fetchPolicy: 'cache-first' }).catch((error: unknown) => {
    throw toAppError(error);
  });
  if (!data) throw new Error('me returned no data');
  return data.me.gender;
}
