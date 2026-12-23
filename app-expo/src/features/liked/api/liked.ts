import type { Reference } from '@apollo/client';
import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback, useState } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { LikedProductsQuery } from '../../../infrastructure/graphql/gql/graphql';

/** Core allows 1 to 50 a page (shazlo/feed/selectors.py); the most, so most lists are one page. */
export const LIKED_PAGE = 50;

export const LIKED_PRODUCTS = graphql(`
  query LikedProducts($cursor: String, $limit: Int) {
    likedProducts(cursor: $cursor, limit: $limit) {
      cursor
      product {
        id
        title
        brandName
        vendor {
          id
          name
        }
        images {
          url
          position
        }
        variants {
          id
          size
          pricePaise
          mrpPaise
          inStock
        }
        minPricePaise
        buyable
        externalUrl
      }
    }
  }
`);

const LIKE_REMOVE = graphql(`
  mutation LikeRemove($productId: UUID!) {
    likeRemove(productId: $productId)
  }
`);

export type LikedProduct = LikedProductsQuery['likedProducts'][number]['product'];

export type LikedState =
  | { kind: 'loading' }
  | { kind: 'failed'; offline: boolean; retry: () => void }
  | {
      kind: 'ready';
      products: readonly LikedProduct[];
      /** False while Core may have more pages. */
      complete: boolean;
      loadMore: () => void;
    };

/**
 * The Liked list from Core (architecture section 8: only `likedProducts` counts as liked).
 * `cache-and-network`, refreshed by the caller whenever the tab comes into view.
 */
export function useLikedProducts(): { state: LikedState; refresh: () => void } {
  const { data, error, refetch, fetchMore } = useQuery(LIKED_PRODUCTS, {
    variables: { limit: LIKED_PAGE },
    fetchPolicy: 'cache-and-network',
  });
  /** A page shorter than asked was the last one. */
  const [exhausted, setExhausted] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const liked = data?.likedProducts;

  const refresh = useCallback(() => {
    setExhausted(false);
    void refetch().catch(() => undefined);
  }, [refetch]);

  if (liked) {
    const complete = exhausted || liked.length < LIKED_PAGE;
    const last = liked.at(-1);
    return {
      refresh,
      state: {
        kind: 'ready',
        products: liked.map((like) => like.product),
        complete,
        loadMore: () => {
          if (complete || loadingMore || !last) return;
          setLoadingMore(true);
          fetchMore({ variables: { cursor: last.cursor, limit: LIKED_PAGE } })
            .then((page) => {
              if ((page.data?.likedProducts.length ?? 0) < LIKED_PAGE) setExhausted(true);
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

/**
 * Takes a product off the Liked list. Safe to repeat (operationPolicies: LikeRemove). On success
 * the item leaves the cached list; Core keeps the person's taste as it was. Rejects with AppError.
 */
export function useLikeRemove(): (productId: string) => Promise<void> {
  const client = useApolloClient();
  return useCallback(
    async (productId: string) => {
      await client
        .mutate({
          mutation: LIKE_REMOVE,
          variables: { productId },
          update(cache) {
            cache.modify({
              fields: {
                likedProducts(existing: readonly Reference[] = [], { readField }) {
                  return existing.filter(
                    (like) => readField('id', readField<Reference>('product', like)) !== productId,
                  );
                },
              },
            });
          },
        })
        .catch((error: unknown) => {
          throw toAppError(error);
        });
    },
    [client],
  );
}
