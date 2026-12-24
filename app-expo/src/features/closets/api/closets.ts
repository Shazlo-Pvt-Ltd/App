import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { ClosetsQuery } from '../../../infrastructure/graphql/gql/graphql';

/**
 * The person's closets, with what a card shows: the name, how many pieces, who is in it, and the
 * newest pieces' photos for the cover. Core has no cover field, so the photos come from the
 * pieces themselves (Core loads them all for each closet anyway) until it has one (core-asks P3 #11).
 */
export const CLOSETS = graphql(`
  query Closets {
    me {
      id
    }
    closets {
      id
      name
      itemCount
      members {
        id
        firstName
        role
      }
      items {
        id
        images {
          url
          position
        }
      }
    }
  }
`);

/** Makes a closet; the person is its owner. Not safe to resend: a repeat makes a second closet. */
export const CLOSET_CREATE = graphql(`
  mutation ClosetCreate($name: String!) {
    closetCreate(name: $name) {
      id
      name
    }
  }
`);

/**
 * Saves one piece into several of the person's closets at once, all or nothing. Adding a piece
 * that is already there is fine, so it is safe to resend.
 */
export const CLOSET_ADD_ITEM = graphql(`
  mutation ClosetAddItem($closetIds: [UUID!]!, $productId: UUID!) {
    closetAddItem(closetIds: $closetIds, productId: $productId) {
      id
      itemCount
    }
  }
`);

export type ClosetSummary = ClosetsQuery['closets'][number];

/** Core's limits (shazlo/closets/services.py). */
export const CLOSET_NAME_MAX = 80;
export const CLOSETS_MAX = 50;

export type ClosetsState =
  | { kind: 'loading' }
  | { kind: 'failed'; offline: boolean; retry: () => void }
  | { kind: 'ready'; closets: readonly ClosetSummary[]; meId: string };

/**
 * `cache-and-network`, and asked for again by the caller each time the tab comes into view. While
 * `active` is false it does not ask by itself, and closets already loaded stay (Apollo keeps a skipped query's
 * data) for a sheet sliding away; active again, they are asked for afresh, even after a failure.
 */
export function useClosets(active = true): { state: ClosetsState; refresh: () => void } {
  const { data, error, refetch } = useQuery(CLOSETS, { fetchPolicy: 'cache-and-network', skip: !active });
  const refresh = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  if (data) return { refresh, state: { kind: 'ready', closets: data.closets, meId: data.me.id } };
  if (error) {
    const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
    return { refresh, state: { kind: 'failed', offline, retry: refresh } };
  }
  return { refresh, state: { kind: 'loading' } };
}

/** Makes a closet and asks for the list again. Resolves with its id; rejects with an AppError. */
export function useClosetCreate(): (name: string) => Promise<string> {
  const client = useApolloClient();
  return useCallback(
    async (name: string) => {
      const { data } = await client
        .mutate({ mutation: CLOSET_CREATE, variables: { name }, refetchQueries: [CLOSETS] })
        .catch((error: unknown) => {
          throw toAppError(error);
        });
      if (!data)
        throw new AppError({ kind: 'unexpected', code: 'no_data', message: 'closetCreate answered without data' });
      return data.closetCreate.id;
    },
    [client],
  );
}

/** Saves the piece into these closets, then My Closets is read again. Rejects with an AppError. */
export function useClosetAddItem(): (closetIds: readonly string[], productId: string) => Promise<void> {
  const client = useApolloClient();
  return useCallback(
    async (closetIds: readonly string[], productId: string) => {
      await client
        .mutate({
          mutation: CLOSET_ADD_ITEM,
          variables: { closetIds: [...closetIds], productId },
          refetchQueries: [CLOSETS],
          awaitRefetchQueries: true,
        })
        .catch((error: unknown) => {
          throw toAppError(error);
        });
    },
    [client],
  );
}
