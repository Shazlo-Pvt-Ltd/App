import { useApolloClient } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { OrderStatus } from '../domain/orderCard';
import { ORDER } from './order';

/**
 * Asks to send pieces of a delivered order back (S-37). Rules from Core (shazlo/orders/returns.py
 * return_request, shazlo/orders/order_graphql.py):
 * - Customers only. Rate limited by order_write_user, 30 a minute.
 * - `reason` is trimmed and must be 1 to 300 characters (validation_error, extra.fields.reason).
 *   It is free text: Core has no reason codes yet (core-asks P1 #3), so the app sends the chosen
 *   reason's label as the string.
 * - At least one item (validation_error, extra.fields.itemIds).
 * - not_found for an order that is not theirs, or an item that is not in it.
 * - invalid_transition (extra.from, extra.to) unless the order is DELIVERED.
 * - return_not_allowed when a piece cannot go back, with extra.items
 *   { <orderItemId>: 'not_returnable' | 'window_closed' }. Each piece's window counts from delivery.
 * - Whole lines are returned (the line's quantity).
 * - The order moves to RETURN_REQUESTED, which also stops a second request: one open return per
 *   order. The vendor then approves (RETURNED) or declines (back to DELIVERED; the reason is not
 *   exposed to the app).
 *
 * Never resent by the link (UNSAFE_MUTATION): after a lost answer a resend would be refused with
 * invalid_transition, which would mislead. The screen reads the order again instead, as OrderCancel
 * does.
 */
export const RETURN_REQUEST = graphql(`
  mutation ReturnRequest($orderId: UUID!, $itemIds: [UUID!]!, $reason: String!) {
    returnRequest(orderId: $orderId, itemIds: $itemIds, reason: $reason) {
      id
      status
      history {
        status
        at
      }
    }
  }
`);

/**
 * Sends a return request once. Core's answer (the status and its history) updates Order:<id> in the
 * cache, so Order details and Your orders show Return requested. Rejects with an AppError.
 */
export function useReturnRequest(): (orderId: string, itemIds: readonly string[], reason: string) => Promise<void> {
  const client = useApolloClient();
  return useCallback(
    async (orderId: string, itemIds: readonly string[], reason: string) => {
      await client
        .mutate({ mutation: RETURN_REQUEST, variables: { orderId, itemIds: [...itemIds], reason } })
        .catch((error: unknown) => {
          throw toAppError(error);
        });
    },
    [client],
  );
}

/**
 * Reads the order from Core again, past the cache, after a request whose answer was lost: did the
 * return go through? The answer also lands in the cache, so the screens show it. Resolves with the
 * order's status, or null when Core could not be asked or the order is gone.
 */
export function useOrderStatusCheck(): (orderId: string) => Promise<OrderStatus | null> {
  const client = useApolloClient();
  return useCallback(
    async (orderId: string) => {
      const answer = await client
        .query({ query: ORDER, variables: { id: orderId }, fetchPolicy: 'network-only' })
        .catch(() => null);
      return answer?.data?.order?.status ?? null;
    },
    [client],
  );
}
