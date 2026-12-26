import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { OrderQuery } from '../../../infrastructure/graphql/gql/graphql';

export const ORDER = graphql(`
  query Order($id: UUID!) {
    order(id: $id) {
      id
      number
      status
      paymentMethod
      totalPaise
      placedAt
      vendor {
        id
        name
      }
      items {
        id
        title
        size
        imageUrl
        unitPricePaise
        quantity
      }
      history {
        status
        at
      }
      deliveryAddress {
        recipientName
        line1
        line2
        city
        pincode
      }
    }
  }
`);

/**
 * Cancels the person's own order while it is placed or confirmed. Not resent by the link: a second
 * cancel after a lost answer would be refused as not_cancellable, so the screen asks for the order
 * again instead, to show how it really stands.
 */
export const ORDER_CANCEL = graphql(`
  mutation OrderCancel($id: UUID!) {
    orderCancel(id: $id) {
      id
      status
      history {
        status
        at
      }
    }
  }
`);

export type OrderDetail = NonNullable<OrderQuery['order']>;

export type OrderState =
  | { kind: 'loading' }
  | { kind: 'failed'; offline: boolean; retry: () => void }
  /** Core answered null: no such order, or not this person's. */
  | { kind: 'gone' }
  | { kind: 'ready'; order: OrderDetail };

/** One order from Core; `cache-and-network`, so a status changed by the shop shows. */
export function useOrder(orderId: string): { state: OrderState; refresh: () => Promise<void> } {
  const { data, error, refetch } = useQuery(ORDER, { variables: { id: orderId }, fetchPolicy: 'cache-and-network' });
  const refresh = useCallback(async () => {
    await refetch().catch(() => undefined);
  }, [refetch]);
  if (data?.order === null) return { refresh, state: { kind: 'gone' } };
  if (data?.order) return { refresh, state: { kind: 'ready', order: data.order } };
  if (error) {
    const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
    return { refresh, state: { kind: 'failed', offline, retry: () => void refresh() } };
  }
  return { refresh, state: { kind: 'loading' } };
}

/** Cancels the order; the cached order (and so the list) takes Core's answer. Rejects with an AppError. */
export function useOrderCancel(): (orderId: string) => Promise<void> {
  const client = useApolloClient();
  return useCallback(
    async (orderId: string) => {
      await client.mutate({ mutation: ORDER_CANCEL, variables: { id: orderId } }).catch((error: unknown) => {
        throw toAppError(error);
      });
    },
    [client],
  );
}
