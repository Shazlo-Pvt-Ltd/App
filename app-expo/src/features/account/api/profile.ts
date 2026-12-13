import { useQuery } from '@apollo/client/react';

import { graphql } from '../../../infrastructure/graphql/gql';

const PROFILE_SUMMARY = graphql(`
  query ProfileSummary {
    me {
      id
      firstName
      email
    }
    addresses {
      id
    }
  }
`);

export interface ProfileSummary {
  firstName: string;
  email: string | null;
  addressCount: number;
}

/**
 * What the Profile header and the Addresses row show. Asked only for a customer (a guest has no
 * name, email or addresses). `cache-and-network`: a name changed elsewhere shows on the next visit.
 */
export function useProfileSummary(isCustomer: boolean): ProfileSummary | null {
  const { data } = useQuery(PROFILE_SUMMARY, { skip: !isCustomer, fetchPolicy: 'cache-and-network' });
  if (!data) return null;
  return { firstName: data.me.firstName, email: data.me.email ?? null, addressCount: data.addresses.length };
}
