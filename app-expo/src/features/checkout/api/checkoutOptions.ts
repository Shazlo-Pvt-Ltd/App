import type { ApolloClient } from '@apollo/client';
import { useQuery } from '@apollo/client/react';

import { graphql } from '../../../infrastructure/graphql/gql';
import type { CheckoutAddressesQuery } from '../../../infrastructure/graphql/gql/graphql';
import type { DeliveryPayment } from './checkout';

/** The payment methods Core accepts right now. */
export const CHECKOUT_OPTIONS = graphql(`
  query CheckoutOptions {
    publicConfig {
      paymentMethods
    }
  }
`);

/**
 * The saved addresses, as far as checkout needs them: which is the default, and every field Core
 * copies into a quote, so an edit since the quote was asked for is seen (domain/review.ts).
 */
export const CHECKOUT_ADDRESSES = graphql(`
  query CheckoutAddresses {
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
    }
  }
`);

export type CheckoutAddressChoice = CheckoutAddressesQuery['addresses'][number];

export type AddressChoices =
  | { kind: 'loading' }
  | { kind: 'failed'; retry: () => void }
  | { kind: 'ready'; addresses: readonly CheckoutAddressChoice[] };

/**
 * Shares the cached `addresses` list with the Addresses screens, so a new address shows here too,
 * and an edited one: addressSave answers with the whole Address, which updates it in the cache.
 */
export function useCheckoutAddresses(): AddressChoices {
  const { data, error, refetch } = useQuery(CHECKOUT_ADDRESSES, { fetchPolicy: 'cache-and-network' });
  if (data) return { kind: 'ready', addresses: data.addresses };
  if (error) return { kind: 'failed', retry: () => void refetch().catch(() => undefined) };
  return { kind: 'loading' };
}

const DELIVERY_PAYMENTS: readonly DeliveryPayment[] = ['COD', 'UPI_ON_DELIVERY'];

export type PaymentOptions =
  { kind: 'loading' } | { kind: 'failed'; retry: () => void } | { kind: 'ready'; methods: readonly DeliveryPayment[] };

/**
 * What Core lists, paid on delivery only: online payment comes in P7 (decided 2026-12-17), so
 * ONLINE is never offered even when Core lists it.
 */
export function usePaymentOptions(): PaymentOptions {
  const { data, error, refetch } = useQuery(CHECKOUT_OPTIONS);
  if (data) {
    const listed = new Set<string>(data.publicConfig.paymentMethods);
    return { kind: 'ready', methods: DELIVERY_PAYMENTS.filter((method) => listed.has(method)) };
  }
  if (error) return { kind: 'failed', retry: () => void refetch().catch(() => undefined) };
  return { kind: 'loading' };
}

/**
 * After a checkout ends, the bag (and, once orders were placed, the orders list) is fetched from
 * Core again: an order empties the bag, and a refusal (`cart_changed`, `stock_unavailable`)
 * means the bag on the phone is out of date (section 11.2, rule 3).
 */
export function refreshAfterCheckout(client: ApolloClient, ordersPlaced: boolean): void {
  client.cache.evict({ id: 'ROOT_QUERY', fieldName: 'cart' });
  if (ordersPlaced) client.cache.evict({ id: 'ROOT_QUERY', fieldName: 'orders' });
  client.cache.gc();
  // The bag tab and its badge watch `Bag`; asked by name, since features do not import each other.
  void client.refetchQueries({ include: ['Bag'] }).catch(() => undefined);
}
