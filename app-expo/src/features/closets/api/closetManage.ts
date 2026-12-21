import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback, useMemo } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import { CLOSETS } from './closets';

/*
 * Rename and Delete under a closet's More options (Core #131, shazlo/closets/services.py and
 * shazlo/closets/graphql.py). Both are for customers only and rate limited by closet_write_user,
 * 60 a minute.
 */

/**
 * Gives a closet a new name, which every member sees.
 * - The owner and editors may (not only the owner). A viewer gets closet_read_only; someone who is
 *   not a member gets not_found.
 * - The name is trimmed and must be 1 to 80 characters (validation_error, extra.fields.name
 *   'Use 1 to 80 characters').
 * - A name another closet already has is not refused (core-asks P3 #13).
 * The name is set absolutely, so a repeat changes nothing (SAFE_MUTATION). The answer carries the
 * id, so the cached closet takes the new name.
 */
export const CLOSET_RENAME = graphql(`
  mutation ClosetRename($closetId: UUID!, $name: String!) {
    closetRename(closetId: $closetId, name: $name) {
      id
      name
    }
  }
`);

/**
 * Deletes a closet for every member.
 * - Only the owner may (not_owner otherwise).
 * - A closet already gone, or one the person is not in, answers true and does nothing, so a resend
 *   after a lost answer is safe (SAFE_MUTATION) and nothing is revealed about other people's closets.
 * - Its members, items and invite links go with it.
 */
export const CLOSET_DELETE = graphql(`
  mutation ClosetDelete($closetId: UUID!) {
    closetDelete(closetId: $closetId)
  }
`);

/**
 * Renames the closet. Core's answer carries the closet's id and new name, so the cached closet
 * changes in place: its title here and its card in My Closets. Rejects with an AppError.
 */
export function useClosetRename(): (closetId: string, name: string) => Promise<void> {
  const client = useApolloClient();
  return useCallback(
    async (closetId: string, name: string) => {
      await client.mutate({ mutation: CLOSET_RENAME, variables: { closetId, name } }).catch(rethrow);
    },
    [client],
  );
}

export interface ClosetDelete {
  /** Deletes the closet on Core, and only that: the cache keeps it. Rejects with an AppError. */
  deleteCloset(closetId: string): Promise<void>;
  /**
   * Drops the deleted closet from the cache and asks for My Closets again. Called only once the
   * closet's screen has gone, so its query, still mounted while the screen slides away, never asks
   * Core again and shows the closet as gone.
   */
  forget(closetId: string): void;
}

export function useClosetDelete(): ClosetDelete {
  const client = useApolloClient();
  const deleteCloset = useCallback(
    async (closetId: string) => {
      await client.mutate({ mutation: CLOSET_DELETE, variables: { closetId } }).catch(rethrow);
    },
    [client],
  );
  const forget = useCallback(
    (closetId: string) => {
      client.cache.evict({ id: client.cache.identify({ __typename: 'Closet', id: closetId }) });
      client.cache.gc();
      // My Closets drops the closet at once (a list skips what the cache no longer has); this
      // confirms it with Core where the list is showing.
      void client.refetchQueries({ include: [CLOSETS] }).catch(() => undefined);
    },
    [client],
  );
  return useMemo(() => ({ deleteCloset, forget }), [deleteCloset, forget]);
}

/**
 * The names of the person's other closets, which a new name may not repeat: Core does not refuse a
 * second closet of one name (core-asks P3 #13). Read from the cache once My Closets has loaded, and
 * asked for once otherwise. Empty while `active` is false or the list is on its way.
 */
export function useOtherClosetNames(closetId: string, active: boolean): readonly string[] {
  const { data } = useQuery(CLOSETS, { fetchPolicy: 'cache-first', skip: !active });
  return useMemo(
    () => (data?.closets ?? []).filter((closet) => closet.id !== closetId).map((closet) => closet.name),
    [data, closetId],
  );
}

function rethrow(error: unknown): never {
  throw toAppError(error);
}
