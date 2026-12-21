import type { ApolloClient } from '@apollo/client';
import { useApolloClient } from '@apollo/client/react';
import { useCallback } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { addFailureKey, addToBag } from './addToBag';
import { CART_REMOVE } from './bag';

/** What a size change needs to know of the line. */
export interface LineToChange {
  id: string;
  quantity: number;
  variant: { id: string };
  /** Named when a failed change leaves the piece out of the bag. */
  product: { title: string };
}

export type SizeChange =
  | { ok: true }
  /** Core did not take the line out (or never heard): nothing changed. */
  | { ok: false; step: 'remove'; error: AppError }
  /**
   * The line came out but the new size did not go in. `restored` says whether the old size went
   * back, as a new line at the bottom of the bag.
   */
  | { ok: false; step: 'add'; error: AppError; restored: boolean };

/**
 * Changes a bag line to another size of the same piece. Core has no cartSetVariant yet (core-asks
 * P1 #1), so this takes the line out, then adds the new size with the line's quantity: two calls
 * that are not atomic. The new size comes back as a new line, with a new id, at the bottom of the
 * bag (Core orders lines by when they were added).
 *
 * Taken out first, as decided in the README: an add first would merge into a line that already
 * holds the size, or be refused when the bag is full. If the add then fails, the old size is added
 * back with the same quantity. Core's cartAdd does not check stock, so a sold-out size can go back
 * too; the put-back fails when Core cannot be reached or errs, or refuses the piece itself (no
 * longer buyable, its store blocked), and the line has then left the bag.
 *
 * The caller must not pick a size another line holds: Core would add to that line instead.
 */
export async function changeLineSize(client: ApolloClient, line: LineToChange, variantId: string): Promise<SizeChange> {
  try {
    await client.mutate({ mutation: CART_REMOVE, variables: { lineId: line.id } });
  } catch (error) {
    return { ok: false, step: 'remove', error: toAppError(error) };
  }
  try {
    await addToBag(client, variantId, line.quantity);
    return { ok: true };
  } catch (error) {
    const restored = await addToBag(client, line.variant.id, line.quantity).then(
      () => true,
      () => false,
    );
    return { ok: false, step: 'add', error: error as AppError, restored };
  }
}

export interface SizeChangeResult {
  ok: boolean;
  /** Why the size did not change, to tell the person; null when it changed. */
  message: string | null;
}

/**
 * changeLineSize for screens: never rejects. A failure is worded as an add to bag would be, unless
 * the old size could not go back: the person is then told plainly that the piece left the bag.
 */
export function useChangeLineSize(): (line: LineToChange, variantId: string) => Promise<SizeChangeResult> {
  const client = useApolloClient();
  const { t } = useTranslation();
  return useCallback(
    async (line: LineToChange, variantId: string) => {
      const change = await changeLineSize(client, line, variantId);
      if (change.ok) return { ok: true, message: null };
      if (change.step === 'add') {
        const message = change.restored
          ? t(addFailureKey(change.error))
          : t('bag.changeLost', { title: line.product.title });
        return { ok: false, message };
      }
      return { ok: false, message: t(change.error.kind === 'network' ? 'bag.changeOffline' : 'bag.changeFailed') };
    },
    [client, t],
  );
}
