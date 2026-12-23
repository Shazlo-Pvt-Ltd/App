import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';

const FEED_RESTART = graphql(`
  mutation FeedRestart {
    feedRestart
  }
`);

/** "Start swiping again": Core shows products this person already swiped once more. */
export async function restartFeed(client: ApolloClient): Promise<void> {
  await client.mutate({ mutation: FEED_RESTART }).catch((error: unknown) => {
    throw toAppError(error);
  });
}
