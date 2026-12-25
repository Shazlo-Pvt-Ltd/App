import { NetworkStatus, type Reference } from '@apollo/client';
import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback, useEffect, useRef, useState } from 'react';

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
export function useLikedProducts(): { state: LikedState; refresh: () => Promise<void> } {
  const { data, error, networkStatus, refetch, client } = useQuery(LIKED_PRODUCTS, {
    variables: { limit: LIKED_PAGE },
    fetchPolicy: 'cache-and-network',
  });
  /**
   * Core's newest page was shorter than asked, so it was the last; null before any answer. Kept from
   * the answer, as removing a like shortens the list but not what Core has.
   */
  const [shortPage, setShortPage] = useState<boolean | null>(null);
  /**
   * The next page being loaded, if any. Forgotten, its answer is not used and another may be asked for.
   * A ref: drawn again when a page fails, FlashList would ask for it at once, over and over.
   */
  const nextPage = useRef<object | null>(null);
  const endReached = useRef(false);
  const liked = data?.likedProducts;

  /** Page one is on its way: the first load, or a refresh. Its answer replaces every page shown. */
  const refreshing = networkStatus === NetworkStatus.loading || networkStatus === NetworkStatus.refetch;
  const [wasRefreshing, setWasRefreshing] = useState(refreshing);
  if (refreshing !== wasRefreshing) {
    setWasRefreshing(refreshing);
    // Just landed, the list is exactly Core's answer. After a failure it, and what is known of it, stand.
    if (!refreshing && liked && networkStatus !== NetworkStatus.error) setShortPage(liked.length < LIKED_PAGE);
  }

  /** Resolves once Core has answered, or the request failed: the query's state says which. */
  const refresh = useCallback(
    () =>
      refetch().then(
        () => undefined,
        () => undefined,
      ),
    [refetch],
  );

  const complete = shortPage ?? (liked !== undefined && liked.length < LIKED_PAGE);
  const last = liked?.at(-1);
  const loadMore = () => {
    if (complete || nextPage.current || !last) return;
    if (refreshing) {
      endReached.current = true;
      return;
    }
    const request = (nextPage.current = {});
    const variables = { cursor: last.cursor, limit: LIKED_PAGE };
    // Not `fetchMore`, which always adds its answer to the list. Never joined to an earlier request
    // for the same page, which may be one that will not answer.
    client
      .query({ query: LIKED_PRODUCTS, variables, fetchPolicy: 'no-cache', context: { queryDeduplication: false } })
      .then(({ data: page }) => {
        if (nextPage.current !== request || !page) return;
        client.writeQuery({ query: LIKED_PRODUCTS, variables, data: page });
        setShortPage(page.likedProducts.length < LIKED_PAGE);
      })
      .catch(() => undefined)
      .finally(() => {
        if (nextPage.current === request) nextPage.current = null;
      });
  };

  useEffect(() => {
    if (refreshing) {
      // Added after page one is replaced, a page asked for before it would leave a gap.
      nextPage.current = null;
    } else if (endReached.current) {
      // The end was reached during the refresh: the list may not say so again, so load the page now.
      endReached.current = false;
      loadMore();
    }
  });

  if (liked) {
    return {
      refresh,
      state: { kind: 'ready', products: liked.map((like) => like.product), complete, loadMore },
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
