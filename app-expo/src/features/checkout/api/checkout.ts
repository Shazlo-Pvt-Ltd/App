import type { ApolloClient } from '@apollo/client';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { AppError } from '../../../infrastructure/graphql/errors';
import { graphql, useFragment as readFragment, type FragmentType } from '../../../infrastructure/graphql/gql';
import type { CheckoutAttemptFieldsFragment, PaymentMethod } from '../../../infrastructure/graphql/gql/graphql';

/** An attempt as Core reports it: its quote (shown on the review) and, once committed, its orders. */
export const CHECKOUT_ATTEMPT_FIELDS = graphql(`
  fragment CheckoutAttemptFields on CheckoutAttempt {
    id
    status
    reason
    expiresAt
    paymentMethod
    totalPaise
    lines {
      productId
      variantId
      title
      size
      color
      imageUrl
      quantity
      unitPricePaise
      lineTotalPaise
    }
    groups {
      vendor {
        id
        name
      }
      subtotalPaise
      deliveryFeePaise
      totalPaise
    }
    deliveryAddress {
      recipientName
      phone
      line1
      line2
      landmark
      city
      state
      pincode
    }
    orders {
      id
      number
      status
      paymentMethod
      totalPaise
      placedAt
      vendor {
        id
        name
      }
    }
  }
`);

/** Prices the bag for review; places nothing. Safe to repeat with the same key (operationPolicies). */
export const CHECKOUT_START = graphql(`
  mutation CheckoutStart($input: CheckoutStartInput!, $idempotencyKey: String!) {
    checkoutStart(input: $input, idempotencyKey: $idempotencyKey) {
      ...CheckoutAttemptFields
    }
  }
`);

/** Places the attempt's quote. Safe to repeat: a committed attempt returns the same orders. */
export const CHECKOUT_CONFIRM = graphql(`
  mutation CheckoutConfirm($attemptId: UUID!) {
    checkoutConfirm(attemptId: $attemptId) {
      attempt {
        ...CheckoutAttemptFields
      }
    }
  }
`);

/** The fence: after it answers, the attempt can never place an order. Safe to repeat. */
export const CHECKOUT_CANCEL = graphql(`
  mutation CheckoutCancel($attemptId: UUID!) {
    checkoutCancel(attemptId: $attemptId) {
      ...CheckoutAttemptFields
    }
  }
`);

export const CHECKOUT_ATTEMPT = graphql(`
  query CheckoutAttempt($id: UUID!) {
    checkoutAttempt(id: $id) {
      ...CheckoutAttemptFields
    }
  }
`);

export const CHECKOUT_ATTEMPT_BY_KEY = graphql(`
  query CheckoutAttemptByKey($idempotencyKey: String!) {
    checkoutAttemptByKey(idempotencyKey: $idempotencyKey) {
      ...CheckoutAttemptFields
    }
  }
`);

export type CoreAttempt = CheckoutAttemptFieldsFragment;
export type DeliveryPayment = Extract<PaymentMethod, 'COD' | 'UPI_ON_DELIVERY'>;

export interface StartInput {
  addressId: string;
  paymentMethod: DeliveryPayment;
}

/** Core's checkout, as the engine uses it. Every failure rejects with an AppError. */
export interface CheckoutCore {
  start(input: StartInput, startKey: string): Promise<CoreAttempt>;
  confirm(attemptId: string): Promise<CoreAttempt>;
  cancel(attemptId: string): Promise<CoreAttempt>;
  /** Null when Core has no such attempt for this person. */
  attempt(attemptId: string): Promise<CoreAttempt | null>;
  attemptByKey(startKey: string): Promise<CoreAttempt | null>;
}

function unmask(data: FragmentType<typeof CHECKOUT_ATTEMPT_FIELDS>): CoreAttempt {
  return readFragment(CHECKOUT_ATTEMPT_FIELDS, data);
}

/** Core answered, but with nothing in it: not a network failure. */
function noData(operation: string): AppError {
  return new AppError({ kind: 'unexpected', code: 'no_data', message: `${operation} answered without data` });
}

function rethrow(error: unknown): never {
  throw toAppError(error);
}

/** Lookups always ask Core: an attempt's state is never read from the cache. */
const FRESH = { fetchPolicy: 'network-only' } as const;

export function createCheckoutCore(client: ApolloClient): CheckoutCore {
  return {
    async start(input, startKey) {
      const { data } = await client
        .mutate({ mutation: CHECKOUT_START, variables: { input, idempotencyKey: startKey } })
        .catch(rethrow);
      if (!data) throw noData('checkoutStart');
      return unmask(data.checkoutStart);
    },
    async confirm(attemptId) {
      const { data } = await client.mutate({ mutation: CHECKOUT_CONFIRM, variables: { attemptId } }).catch(rethrow);
      if (!data) throw noData('checkoutConfirm');
      return unmask(data.checkoutConfirm.attempt);
    },
    async cancel(attemptId) {
      const { data } = await client.mutate({ mutation: CHECKOUT_CANCEL, variables: { attemptId } }).catch(rethrow);
      if (!data) throw noData('checkoutCancel');
      return unmask(data.checkoutCancel);
    },
    async attempt(attemptId) {
      const { data } = await client
        .query({ query: CHECKOUT_ATTEMPT, variables: { id: attemptId }, ...FRESH })
        .catch(rethrow);
      if (!data) throw noData('checkoutAttempt');
      return data.checkoutAttempt ? unmask(data.checkoutAttempt) : null;
    },
    async attemptByKey(startKey) {
      const { data } = await client
        .query({ query: CHECKOUT_ATTEMPT_BY_KEY, variables: { idempotencyKey: startKey }, ...FRESH })
        .catch(rethrow);
      if (!data) throw noData('checkoutAttemptByKey');
      return data.checkoutAttemptByKey ? unmask(data.checkoutAttemptByKey) : null;
    },
  };
}
