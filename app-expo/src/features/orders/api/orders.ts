import { NetworkStatus } from '@apollo/client';
import { useQuery } from '@apollo/client/react';
import { useCallback, useEffect, useRef, useState } from 'react';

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
  const { data, error, networkStatus, refetch, client } = useQuery(ORDERS, {
    variables: { limit: ORDERS_PAGE },
    fetchPolicy: 'cache-and-network',
  });
  /** Core's newest page was shorter than asked, so it was the last; null before any answer. */
  const [shortPage, setShortPage] = useState<boolean | null>(null);
  /** The next page being loaded, if any. Forgotten, its answer is not used and another may be asked for. */
  const nextPage = useRef<object | null>(null);
  const endReached = useRef(false);
  const orders = data?.orders;

  /** Page one is on its way: the first load, or a refresh. Its answer replaces every page shown. */
  const refreshing = networkStatus === NetworkStatus.loading || networkStatus === NetworkStatus.refetch;
  const [wasRefreshing, setWasRefreshing] = useState(refreshing);
  if (refreshing !== wasRefreshing) {
    setWasRefreshing(refreshing);
    // Just landed, the list is exactly Core's answer. After a failure it, and what is known of it, stand.
    if (!refreshing && orders && networkStatus !== NetworkStatus.error) setShortPage(orders.length < ORDERS_PAGE);
  }

  const refresh = useCallback(() => {
    void refetch().catch(() => undefined);
  }, [refetch]);

  const complete = shortPage ?? (orders !== undefined && orders.length < ORDERS_PAGE);
  const last = orders?.at(-1);
  const loadMore = () => {
    if (complete || nextPage.current || !last) return;
    if (refreshing) {
      endReached.current = true;
      return;
    }
    const request = (nextPage.current = {});
    const variables = { cursor: last.cursor, limit: ORDERS_PAGE };
    // Not `fetchMore`, which always adds its answer to the list. Never joined to an earlier request
    // for the same page, which may be one that will not answer.
    client
      .query({ query: ORDERS, variables, fetchPolicy: 'no-cache', context: { queryDeduplication: false } })
      .then(({ data: page }) => {
        if (nextPage.current !== request || !page) return;
        client.writeQuery({ query: ORDERS, variables, data: page });
        setShortPage(page.orders.length < ORDERS_PAGE);
      })
      .catch(() => undefined)
      .finally(() => {
        if (nextPage.current === request) nextPage.current = null;
      });
  };

  useEffect(() => {
    if (refreshing) {
      // Added after page one is replaced, a page asked for before it would leave a gap: ask again then.
      if (nextPage.current) endReached.current = true;
      nextPage.current = null;
    } else if (endReached.current) {
      // The end was reached before the refresh answered: FlatList may not say so again, so load the page now.
      endReached.current = false;
      loadMore();
    }
  });

  if (orders) {
    return { refresh, state: { kind: 'ready', orders, complete, loadMore } };
  }
  if (error) {
    const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
    return { refresh, state: { kind: 'failed', offline, retry: refresh } };
  }
  return { refresh, state: { kind: 'loading' } };
}
