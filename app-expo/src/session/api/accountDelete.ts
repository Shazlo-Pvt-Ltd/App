import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../infrastructure/graphql/gql';

/**
 * Deletes the signed-in person's account (S-43). What Core does (shazlo/auth/graphql.py
 * account_delete, shazlo/auth/services.py delete_account):
 * - It needs a strict principal (a signed-in customer token), and is rate limited by
 *   account_delete_uid, 5 a day.
 * - A sign-in older than FIREBASE_MAX_SIGN_IN_AGE_SECONDS (300) is refused with sign_in_stale before
 *   anything happens, so the person signs in again first.
 * - One transaction anonymises the user row (email, phone and names blanked, an unusable password,
 *   inactive, deleted_at set) and deletes their addresses, devices and social identities. Then,
 *   after the commit and as a best effort, every token issued before now is revoked and the cached
 *   identity is dropped.
 * - Core's sweep removes the Firebase user within about 10 minutes.
 * - Orders keep the money and lose the name, phone, address and note in the 5-minute erasure sweep.
 * - Swipes and closet memberships stay on the anonymised row; deleted members are hidden from
 *   closets.
 *
 * Not repeatable, so never resent by the link (UNSAFE_MUTATION). A repeat with the same token is
 * normally refused unauthenticated `revoked` (the revocation floor applies first); one with a newer
 * token gets `account_deleted`. After a lost answer, runAccountProbe tells which way it went.
 */
export const ACCOUNT_DELETE = graphql(`
  mutation AccountDelete {
    accountDelete
  }
`);

/** The smallest question that needs the identity Core holds: does this account still answer? */
export const ACCOUNT_PROBE = graphql(`
  query AccountProbe {
    me {
      id
    }
  }
`);

/**
 * Asks Core to delete the account. Resolves only when Core answered true; any failure rejects with
 * an AppError (sign_in_stale, rate_limited, network...). B1-delete-ui wires this into bootstrap.
 */
export async function runAccountDelete(client: ApolloClient): Promise<void> {
  const { data } = await client.mutate({ mutation: ACCOUNT_DELETE }).catch((error: unknown) => {
    throw toAppError(error);
  });
  if (data?.accountDelete !== true) throw new Error('accountDelete did not answer true');
}

/**
 * After accountDelete's answer was lost: 'alive' when Core still answers for this identity, 'gone'
 * when it refuses it as `revoked` or `account_deleted` (both mean the deletion went through). Never
 * cached. Any other failure rejects with an AppError, since the outcome is still unknown.
 */
export async function runAccountProbe(client: ApolloClient): Promise<'alive' | 'gone'> {
  try {
    await client.query({ query: ACCOUNT_PROBE, fetchPolicy: 'no-cache' });
    return 'alive';
  } catch (error: unknown) {
    const appError = toAppError(error);
    if (appError.authReason === 'revoked' || appError.authReason === 'account_deleted') return 'gone';
    throw appError;
  }
}
