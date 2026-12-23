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
  /** Named when a failed change leaves both sizes in the bag. */
  product: { title: string };
}

export type SizeChange =
  | { ok: true }
  /** The new size did not go in: the bag is as it was. */
  | { ok: false; step: 'add'; error: AppError }
  /** The add's answer was lost and Core's bag could not be read. The old size is still there. */
  | { ok: false; step: 'unknown'; error: AppError }
  /** The new size went in but the old one was not taken out: the bag holds both. */
  | { ok: false; step: 'remove'; error: AppError };

/**
 * Changes a bag line to another size of the same piece. Core has no cartSetVariant yet (core-asks
 * P1 #1), so this adds the new size with the line's quantity, then takes the old line out: two calls
 * that are not atomic. The new size comes back as a new line, with a new id, at the bottom of the
 * bag (Core orders lines by when they were added).
 *
 * Added first, so that whatever fails, the piece is never lost: at worst the bag holds both sizes
 * and the person is told. The old line comes out only once Core's bag is known to hold the new size.
 * A bag at Core's 50 lines has no room for the second one, so the change is refused as a full bag.
 *
 * The caller must not pick a size another line holds: Core would add to that line instead.
 */
export async function changeLineSize(client: ApolloClient, line: LineToChange, variantId: string): Promise<SizeChange> {
  const added = await addToBag(client, variantId, line.quantity);
  if (added.kind === 'notAdded') return { ok: false, step: 'add', error: added.error };
  if (added.kind === 'unknown') return { ok: false, step: 'unknown', error: added.error };
  try {
    await client.mutate({ mutation: CART_REMOVE, variables: { lineId: line.id } });
    return { ok: true };
  } catch (error) {
    return { ok: false, step: 'remove', error: toAppError(error) };
  }
}

export interface SizeChangeResult {
  ok: boolean;
  /** Why the size did not change, to tell the person; null when it changed. */
  message: string | null;
}

/** changeLineSize for screens: never rejects, and says plainly when both sizes are in the bag. */
export function useChangeLineSize(): (line: LineToChange, variantId: string) => Promise<SizeChangeResult> {
  const client = useApolloClient();
  const { t } = useTranslation();
  return useCallback(
    async (line: LineToChange, variantId: string) => {
      const change = await changeLineSize(client, line, variantId);
      if (change.ok) return { ok: true, message: null };
      switch (change.step) {
        case 'add':
          return { ok: false, message: t(addFailureKey(change.error)) };
        case 'unknown':
          return { ok: false, message: t('bag.changeUnsure') };
        case 'remove':
          return { ok: false, message: t('bag.changeBoth', { title: line.product.title }) };
      }
    },
    [client, t],
  );
}
