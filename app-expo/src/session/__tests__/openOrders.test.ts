import type { ApolloClient } from '@apollo/client';

import { AppError } from '../../infrastructure/graphql/errors';
import type { OrderStatus } from '../../infrastructure/graphql/gql/graphql';
import { runHasOpenOrders } from '../api/openOrders';

const orders = (count: number, status: OrderStatus, from = 0) =>
  Array.from({ length: count }, (_, index) => ({
    id: `o${from + index}`,
    status,
    cursor: `c${from + index}`,
  }));

/** Core's pages, in order, noting what each call asked for. */
function clientWith(...pages: (ReturnType<typeof orders> | Error)[]) {
  const query = jest.fn(async (_options: { variables: { cursor: string | null }; fetchPolicy: string }) => {
    const page = pages.shift();
    if (page === undefined) throw new Error('no page left');
    if (page instanceof Error) throw page;
    return { data: { orders: page } };
  });
  return { client: { query } as unknown as ApolloClient, query };
}

describe('runHasOpenOrders', () => {
  it.each<[OrderStatus, boolean]>([
    ['PLACED', true],
    ['CONFIRMED', true],
    ['SHIPPED', true],
    ['RETURN_REQUESTED', true],
    ['DELIVERED', false],
    ['CANCELLED', false],
    ['RETURNED', false],
    ['REFUNDED', false],
  ])('an order that is %s is open: %s', async (status, open) => {
    const { client } = clientWith([...orders(1, 'DELIVERED'), ...orders(1, status, 1)]);
    await expect(runHasOpenOrders(client)).resolves.toBe(open);
  });

  it('reads every page, from Core and never the cache: an old order can still be open', async () => {
    const { client, query } = clientWith(orders(50, 'DELIVERED'), orders(1, 'SHIPPED', 50));
    await expect(runHasOpenOrders(client)).resolves.toBe(true);
    expect(query.mock.calls.map(([options]) => options.variables.cursor)).toEqual([null, 'c49']);
    expect(query.mock.calls.every(([options]) => options.fetchPolicy === 'no-cache')).toBe(true);
  });

  it('says no for someone who never ordered', async () => {
    await expect(runHasOpenOrders(clientWith([]).client)).resolves.toBe(false);
  });

  it('rejects, rather than say no, when a page cannot be read', async () => {
    const { client } = clientWith(orders(50, 'DELIVERED'), new Error('Network request failed'));
    await expect(runHasOpenOrders(client)).rejects.toBeInstanceOf(AppError);
  });
});
