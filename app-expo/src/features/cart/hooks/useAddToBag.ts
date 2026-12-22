import { useApolloClient } from '@apollo/client/react';
import { useCallback } from 'react';

import { useTranslation } from '../../../lib/i18n';
import { addFailureKey, addToBag, lineHolding } from '../api/addToBag';

export interface AddToBagResult {
  ok: boolean;
  /** What to tell the person: "Added to your bag", or why it was not added. */
  message: string;
}

/**
 * Adds one of a size to the bag of the person signed in now. Never rejects: the result says
 * whether it was added and what to tell the person, so every screen words it the same way.
 *
 * The bag holds one piece of each size (decided 2026-12-21): a size already in the bag is not
 * sent to Core, which would add to that line's quantity, and the result says it is there. An add
 * whose answer was lost is settled by Core's bag, and while that cannot be read nothing more is
 * added, so trying again never makes it two.
 */
export function useAddToBag(): (variantId: string) => Promise<AddToBagResult> {
  const client = useApolloClient();
  const { t } = useTranslation();
  return useCallback(
    async (variantId: string) => {
      const held = await lineHolding(client, variantId);
      if (held === 'unread') return { ok: false, message: t('cart.addUnsure') };
      if (held) {
        const size = held.variant.size;
        return { ok: false, message: size ? t('cart.alreadyInBag', { size }) : t('cart.pieceAlreadyInBag') };
      }
      const outcome = await addToBag(client, variantId);
      if (outcome.kind === 'added') return { ok: true, message: t('cart.added') };
      return {
        ok: false,
        message: t(outcome.kind === 'unknown' ? 'cart.addUnsure' : addFailureKey(outcome.error)),
      };
    },
    [client, t],
  );
}
