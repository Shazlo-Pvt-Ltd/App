import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { graphql } from '../../../infrastructure/graphql/gql';
import type { ClosetInvitePreviewQuery } from '../../../infrastructure/graphql/gql/graphql';
import { AppError } from '../../../infrastructure/graphql/errors';
import { CLOSETS } from './closets';

/**
 * What an invite link shows before joining; no sign-in needed. Null for a revoked, expired,
 * used-up or unknown link alike. Only the inviter's first name is shown of anyone in it.
 */
export const CLOSET_INVITE_PREVIEW = graphql(`
  query ClosetInvitePreview($token: String!) {
    closetInvitePreview(token: $token) {
      closetName
      itemCount
      previews
      inviterFirstName
      memberCount
      role
    }
  }
`);

/** Joins in the invite's role. Someone already in the closet gets it back: safe to resend. */
export const CLOSET_JOIN = graphql(`
  mutation ClosetJoin($token: String!) {
    closetJoin(token: $token) {
      id
      name
    }
  }
`);

export type InvitePreview = NonNullable<ClosetInvitePreviewQuery['closetInvitePreview']>;

export type InviteState =
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void }
  /** Expired, turned off, used up or never real: Core does not say which. */
  | { kind: 'gone' }
  | { kind: 'ready'; invite: InvitePreview };

export function useClosetInvite(token: string): InviteState {
  const { data, error, loading, refetch } = useQuery(CLOSET_INVITE_PREVIEW, {
    variables: { token },
    // A link can be turned off at any time: always asked fresh.
    fetchPolicy: 'network-only',
  });
  const retry = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  if (data) return data.closetInvitePreview ? { kind: 'ready', invite: data.closetInvitePreview } : { kind: 'gone' };
  if (error && !loading) return { kind: 'failed', retry };
  return { kind: 'loading' };
}

/** Joins the closet and returns its id; My Closets is read again so it lists the closet. */
export function useClosetJoin(): (token: string) => Promise<string> {
  const client = useApolloClient();
  return useCallback(
    async (token) => {
      const { data } = await client.mutate({
        mutation: CLOSET_JOIN,
        variables: { token },
        refetchQueries: [{ query: CLOSETS }],
        awaitRefetchQueries: true,
      });
      if (!data)
        throw new AppError({ kind: 'unexpected', code: 'no_data', message: 'closetJoin answered without data' });
      return data.closetJoin.id;
    },
    [client],
  );
}
