import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { AddressesQuery } from '../../../infrastructure/graphql/gql/graphql';

export const ADDRESSES = graphql(`
  query Addresses {
    addresses {
      id
      recipientName
      phone
      line1
      line2
      landmark
      city
      state
      pincode
      isDefault
      label
    }
  }
`);

/**
 * Saves changes to an address that exists (it has an id). Safe to repeat, so it may be retried
 * (operationPolicies: AddressUpdate); a new address goes through AddressCreate, which is not.
 */
export const ADDRESS_UPDATE = graphql(`
  mutation AddressUpdate($input: AddressInput!) {
    addressSave(input: $input) {
      id
      recipientName
      phone
      line1
      line2
      landmark
      city
      state
      pincode
      isDefault
      label
    }
  }
`);

export const ADDRESS_DELETE = graphql(`
  mutation AddressDelete($id: UUID!) {
    addressDelete(id: $id)
  }
`);

export type Address = AddressesQuery['addresses'][number];

/** Core allows 10 saved addresses (shazlo/users/services.py, MAX_ADDRESSES_PER_USER). */
export const ADDRESSES_MAX = 10;

export type AddressesState =
  | { kind: 'loading' }
  | { kind: 'failed'; offline: boolean; retry: () => void }
  /** Default first, then newest first, as Core lists them. */
  | { kind: 'ready'; addresses: readonly Address[] };

/** The person's addresses. Kept in memory only, never written to the phone (section 7). */
export function useAddresses(): AddressesState {
  const { data, error, refetch } = useQuery(ADDRESSES, { fetchPolicy: 'cache-and-network' });
  if (data) return { kind: 'ready', addresses: data.addresses };
  if (error) {
    const offline = (toAppError(error) as Partial<AppError>).kind === 'network';
    return { kind: 'failed', offline, retry: () => void refetch().catch(() => undefined) };
  }
  return { kind: 'loading' };
}

export interface AddressChanges {
  /** Makes this address the default; Core clears the flag on the others. Rejects with an AppError. */
  makeDefault(address: Address): Promise<void>;
  /** Deletes the address; Core makes the newest remaining one the default. Rejects with an AppError. */
  remove(id: string): Promise<void>;
}

export function useAddressChanges(): AddressChanges {
  const client = useApolloClient();
  const makeDefault = useCallback(
    async (address: Address) => {
      const { id, recipientName, phone, line1, line2, landmark, city, state, pincode, label } = address;
      await client
        .mutate({
          mutation: ADDRESS_UPDATE,
          variables: {
            input: { id, recipientName, phone, line1, line2, landmark, city, state, pincode, label, isDefault: true },
          },
          refetchQueries: REFETCH_LIST,
          awaitRefetchQueries: true,
        })
        .catch(rethrow);
    },
    [client],
  );
  const remove = useCallback(
    async (id: string) => {
      await client
        .mutate({
          mutation: ADDRESS_DELETE,
          variables: { id },
          refetchQueries: REFETCH_LIST,
          awaitRefetchQueries: true,
        })
        .catch(rethrow);
    },
    [client],
  );
  return { makeDefault, remove };
}

/** Either change can move the default to another address, so the list is asked for again. */
const REFETCH_LIST = [ADDRESSES];

function rethrow(error: unknown): never {
  throw toAppError(error);
}
