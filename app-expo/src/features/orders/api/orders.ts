import { useQuery } from '@apollo/client/react';
import { useCallback, useState } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { OrdersQuery } from '../../../infrastructure/graphql/gql/graphql';

/** Core lists 20 orders a page unless asked otherwise (shazlo/orders/order_graphql.py). */
export const ORDERS_PAGE = 20;

export const ORDERS = graphql(`
  query Orders($cursor: String, $limit: Int) {
    orders(cursor: $cursor, limit: $limit) {
      id
      number
      status
      paymentMethod
      totalPaise
      placedAt
      cursor
      vendor {
        id
        name
      }
      items {
        id
        imageUrl
        quantity
      }
      history {
        status
        at
      }
    }
  }
`);

export type OrderSummary = OrdersQuery['orders'][number];

export type OrdersState =
  | { kind: 'loading' }
  | { kind: 'failed'; offline: boolean; retry: () => void }
  | {
      kind: 'ready';
      /** Newest first, as Core lists them. */
      orders: readonly OrderSummary[];
      /** False while Core may have more pages. */
      complete: boolean;
      loadMore: () => void;
    };

/**
 * The person's orders from Core, newest first, a page at a time. `cache-and-network`, and asked
 * for again by the caller each time the screen comes into view; a placed order also clears the
 * cached list (refreshAfterCheckout).
 */
export function useOrders(): { state: OrdersState; refresh: () => void } {
  const { data, error, refetch, fetchMore } = useQuery(ORDERS, {
    variables: { limit: ORDERS_PAGE },
    fetchPolicy: 'cache-and-network',
  });
  /** A page shorter than asked was the last one. */
  const [exhausted, setExhausted] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const orders = data?.orders;

  const refresh = useCallback(() => {
    setExhausted(false);
    void refetch().catch(() => undefined);
  }, [refetch]);

  if (orders) {
    const complete = exhausted || orders.length < ORDERS_PAGE;
    const last = orders.at(-1);
    return {
      refresh,
      state: {
        kind: 'ready',
        orders,
        complete,
        loadMore: () => {
          if (complete || loadingMore || !last) return;
          setLoadingMore(true);
          fetchMore({ variables: { cursor: last.cursor, limit: ORDERS_PAGE } })
            .then((page) => {
              if ((page.data?.orders.length ?? 0) < ORDERS_PAGE) setExhausted(true);
            })
            .catch(() => undefined)
            .finally(() => setLoadingMore(false));
        },
      },
    };
  }
  if (error) {
    const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
    return { refresh, state: { kind: 'failed', offline, retry: refresh } };
  }
  return { refresh, state: { kind: 'loading' } };
}
