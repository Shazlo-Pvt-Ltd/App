import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../infrastructure/graphql/gql';
import type { OrderStatus } from '../../infrastructure/graphql/gql/graphql';

/** Core's largest page of orders (shazlo/orders/selectors.py, MAX_PAGE). */
const PAGE = 50;

export const OPEN_ORDERS = graphql(`
  query OpenOrders($cursor: String, $limit: Int) {
    orders(cursor: $cursor, limit: $limit) {
      id
      status
      cursor
    }
  }
`);

/**
 * Orders the person is still needed for: on their way, with a return being decided, or returned and
 * waiting for the refund. Core blanks the name, phone and address on every order of a deleted account
 * (shazlo/orders/erasure.py), these included, so nobody could deliver to them, collect the return or
 * pay them back: cash and UPI refunds are paid by hand. A finished refund moves RETURNED to REFUNDED.
 */
const OPEN: ReadonlySet<OrderStatus> = new Set<OrderStatus>([
  'PLACED',
  'CONFIRMED',
  'SHIPPED',
  'RETURN_REQUESTED',
  'RETURNED',
]);

/**
 * Whether the person has such an order. Every page is read, since an old order can still be open,
 * and always from Core. Any failure rejects with an AppError: the caller must not take it for "no".
 */
export async function runHasOpenOrders(client: ApolloClient): Promise<boolean> {
  let cursor: string | null = null;
  for (;;) {
    const page: { id: string; status: OrderStatus; cursor: string }[] = await client
      .query({ query: OPEN_ORDERS, variables: { cursor, limit: PAGE }, fetchPolicy: 'no-cache' })
      .then(
        (answer) => {
          if (!answer.data) throw new Error('orders returned no data');
          return answer.data.orders;
        },
        (error: unknown) => {
          throw toAppError(error);
        },
      );
    if (page.some((order) => OPEN.has(order.status))) return true;
    const last = page.at(-1);
    if (page.length < PAGE || !last || last.cursor === cursor) return false;
    cursor = last.cursor;
  }
}
