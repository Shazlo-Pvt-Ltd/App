import { useApolloClient } from '@apollo/client/react';
import { useCallback } from 'react';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { addToBag } from '../api/addToBag';

export interface AddToBagResult {
  ok: boolean;
  /** What to tell the person: "Added to your bag", or why it was not added. */
  message: string;
}

/** The message key for a failed add, by Core's code. */
function failureKey(error: unknown): string {
  const failure = error as Partial<AppError> | null;
  if (failure?.kind === 'network') return 'cart.addOffline';
  switch (failure?.code) {
    case 'stock_unavailable':
      return 'cart.addSoldOut';
    case 'cart_full':
    case 'quantity_limit':
      return 'cart.addBagFull';
    case 'not_buyable':
    case 'cannot_add_to_cart':
      return 'cart.addNotBuyable';
    default:
      return 'cart.addFailed';
  }
}

/**
 * Adds one of a size to the bag of the person signed in now. Never rejects: the result says
 * whether it was added and what to tell the person, so every screen words it the same way.
 */
export function useAddToBag(): (variantId: string) => Promise<AddToBagResult> {
  const client = useApolloClient();
  const { t } = useTranslation();
  return useCallback(
    (variantId: string) =>
      addToBag(client, variantId).then(
        () => ({ ok: true, message: t('cart.added') }),
        (error: unknown) => ({ ok: false, message: t(failureKey(error)) }),
      ),
    [client, t],
  );
}
