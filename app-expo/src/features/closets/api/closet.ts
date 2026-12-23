import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { ClosetQuery } from '../../../infrastructure/graphql/gql/graphql';
import { CLOSETS } from './closets';

/** One closet with its pieces and who added each, and who the person asking is (for "you"). */
export const CLOSET = graphql(`
  query Closet($id: UUID!) {
    me {
      id
    }
    closet(id: $id) {
      id
      name
      itemCount
      members {
        id
        firstName
        role
      }
      entries {
        addedAt
        addedBy {
          id
          firstName
        }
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
          shareUrl
          rating {
            average
            count
          }
          sizeChart {
            sizeGroup
            unit
            columns
            rows {
              size
              values
            }
            photoUrl
          }
        }
      }
    }
  }
`);

/** Takes a piece out; removing one that is not there is fine, so it is safe to resend. */
export const CLOSET_REMOVE_ITEM = graphql(`
  mutation ClosetRemoveItem($closetId: UUID!, $productId: UUID!) {
    closetRemoveItem(closetId: $closetId, productId: $productId) {
      id
      itemCount
    }
  }
`);

/**
 * Adds one of each of these pieces to the person's own bag, all or nothing. It adds to the
 * quantity, so like cartAdd it is resent only when Core refused before doing anything.
 */
export const CLOSET_ADD_TO_CART = graphql(`
  mutation ClosetAddToCart($closetId: UUID!, $productIds: [UUID!]!) {
    closetAddToCart(closetId: $closetId, productIds: $productIds) {
      subtotalPaise
    }
  }
`);

/**
 * Leaves the closet. The last person out deletes it; an owner leaving hands it to the earliest
 * editor. Leaving one you are not in does nothing, so it is safe to resend.
 */
export const CLOSET_LEAVE = graphql(`
  mutation ClosetLeave($closetId: UUID!) {
    closetLeave(closetId: $closetId)
  }
`);

/**
 * A new invite link's token for the closet, joining as editor or viewer. Each call makes another
 * link (a closet has at most 10 live ones), so it is never resent after a lost answer.
 */
export const CLOSET_INVITE = graphql(`
  mutation ClosetInvite($closetId: UUID!, $role: ClosetInviteRole!) {
    closetInvite(closetId: $closetId, role: $role)
  }
`);

/** Turns off every live invite link of the closet (owner only). Safe to resend. */
export const CLOSET_INVITE_REVOKE = graphql(`
  mutation ClosetInviteRevoke($closetId: UUID!) {
    closetInviteRevoke(closetId: $closetId)
  }
`);

/** Where invite links point: Core's website address. */
export const SHARE_CONFIG = graphql(`
  query ShareConfig {
    publicConfig {
      webBaseUrl
    }
  }
`);

export type ClosetDetail = NonNullable<ClosetQuery['closet']>;
export type ClosetPiece = ClosetDetail['entries'][number];

export type ClosetState =
  | { kind: 'loading' }
  | { kind: 'failed'; offline: boolean; retry: () => void }
  /** Core answered null: not a member (or no such closet), so nothing is shown. */
  | { kind: 'gone' }
  | { kind: 'ready'; closet: ClosetDetail; meId: string };

export function useCloset(closetId: string): { state: ClosetState; refresh: () => Promise<void> } {
  const { data, error, refetch } = useQuery(CLOSET, { variables: { id: closetId }, fetchPolicy: 'cache-and-network' });
  const refresh = useCallback(async () => {
    await refetch().catch(() => undefined);
  }, [refetch]);
  if (data?.closet === null) return { refresh, state: { kind: 'gone' } };
  if (data?.closet) return { refresh, state: { kind: 'ready', closet: data.closet, meId: data.me.id } };
  if (error) {
    const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
    return { refresh, state: { kind: 'failed', offline, retry: () => void refresh() } };
  }
  return { refresh, state: { kind: 'loading' } };
}

export interface ClosetChanges {
  /** Takes the piece out, then reads the closet (and My Closets) again. Rejects with an AppError. */
  remove(closetId: string, productId: string): Promise<void>;
  /** Adds one of each to the bag, then the bag is read again. Rejects with an AppError. */
  addToBag(closetId: string, productIds: readonly string[]): Promise<void>;
  /** Leaves the closet; My Closets is read again. Rejects with an AppError. */
  leave(closetId: string): Promise<void>;
}

export function useClosetChanges(): ClosetChanges {
  const client = useApolloClient();
  const remove = useCallback(
    async (closetId: string, productId: string) => {
      await client
        .mutate({
          mutation: CLOSET_REMOVE_ITEM,
          variables: { closetId, productId },
          refetchQueries: [{ query: CLOSET, variables: { id: closetId } }, CLOSETS],
          awaitRefetchQueries: true,
        })
        .catch(rethrow);
    },
    [client],
  );
  const addToBag = useCallback(
    async (closetId: string, productIds: readonly string[]) => {
      await client
        .mutate({ mutation: CLOSET_ADD_TO_CART, variables: { closetId, productIds: [...productIds] } })
        .catch(rethrow);
      // The bag changed: dropped from the cache, so the bag and its badge are read fresh from Core
      // (whichever is showing now asks at once; the rest when they next show).
      client.cache.evict({ id: 'ROOT_QUERY', fieldName: 'cart' });
      client.cache.gc();
    },
    [client],
  );
  const leave = useCallback(
    async (closetId: string) => {
      await client
        .mutate({
          mutation: CLOSET_LEAVE,
          variables: { closetId },
          refetchQueries: [CLOSETS],
          awaitRefetchQueries: true,
        })
        .catch(rethrow);
    },
    [client],
  );
  return { remove, addToBag, leave };
}

function rethrow(error: unknown): never {
  throw toAppError(error);
}
