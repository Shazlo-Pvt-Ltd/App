import { useApolloClient, useQuery } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { AddressesQuery } from '../../../infrastructure/graphql/gql/graphql';
import type { AddressFields } from '../domain/addressForm';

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

/**
 * Saves a new address (no id). Not safe to repeat: a resend after a lost answer could save it twice,
 * so it is never retried by the link (operationPolicies: AddressCreate).
 */
export const ADDRESS_CREATE = graphql(`
  mutation AddressCreate($input: AddressInput!) {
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

/** Do we deliver to this pincode? Public in Core, and one lookup. */
export const SERVICEABILITY = graphql(`
  query Serviceability($pincode: String!) {
    serviceability(pincode: $pincode)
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

/**
 * Saves the form: a new address when `fields.id` is null, else changes to that one. Resolves once
 * the list is fresh again. Rejects with an AppError.
 */
export function useAddressSave(): (fields: AddressFields) => Promise<void> {
  const client = useApolloClient();
  return useCallback(
    async (fields: AddressFields) => {
      const { id, ...rest } = fields;
      const sent = id
        ? client.mutate({ mutation: ADDRESS_UPDATE, variables: { input: { id, ...rest } }, ...REFRESH })
        : client.mutate({ mutation: ADDRESS_CREATE, variables: { input: rest }, ...REFRESH });
      await sent.catch(rethrow);
    },
    [client],
  );
}

export type Serviceability = 'unknown' | 'checking' | 'yes' | 'no';

/** Whether we deliver to this pincode, asked only for a complete one (null otherwise). */
export function useServiceability(pincode: string | null): Serviceability {
  const { data, error } = useQuery(SERVICEABILITY, {
    variables: { pincode: pincode ?? '' },
    skip: pincode === null,
  });
  // Unanswered (offline, say) is not "no": the line is simply left out.
  if (pincode === null || error) return 'unknown';
  if (!data) return 'checking';
  return data.serviceability ? 'yes' : 'no';
}

/** Either change can move the default to another address, so the list is asked for again. */
const REFETCH_LIST = [ADDRESSES];
const REFRESH = { refetchQueries: REFETCH_LIST, awaitRefetchQueries: true } as const;

function rethrow(error: unknown): never {
  throw toAppError(error);
}
