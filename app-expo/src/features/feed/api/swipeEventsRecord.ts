import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { SwipeEvent, SwipeEventResult } from '../swipe-events/domain/queue';

const SWIPE_EVENTS_RECORD = graphql(`
  mutation SwipeEventsRecord($inputs: [SwipeInput!]!) {
    swipeEventsRecord(inputs: $inputs) {
      results {
        clientEventId
        status
        code
        field
      }
    }
  }
`);

/**
 * Sends one batch through this identity's client. The flusher, not Apollo, retries it. Failures are
 * rethrown as AppError, so the flusher can read Core's code and retry_after.
 */
export async function sendSwipeEvents(
  client: ApolloClient,
  events: readonly SwipeEvent[],
): Promise<readonly SwipeEventResult[]> {
  const { data } = await client
    .mutate({
      mutation: SWIPE_EVENTS_RECORD,
      variables: {
        inputs: events.map((event) => ({
          clientEventId: event.clientEventId,
          productId: event.productId,
          action: event.action,
          slateId: event.slateId,
          position: event.position,
          dwellMs: event.dwellMs,
        })),
      },
    })
    .catch((error: unknown) => {
      throw toAppError(error);
    });
  if (!data) throw new Error('swipeEventsRecord returned no data');
  return data.swipeEventsRecord.results;
}
