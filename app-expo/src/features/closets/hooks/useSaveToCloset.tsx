import { useCallback, useState, type ReactElement } from 'react';

import type { CardProduct } from '../../../ui';
import { SaveToClosetSheet, type SaveResult } from '../components/SaveToClosetSheet';

/**
 * Save to closet for any screen: `ask` opens the sheet for a piece and resolves when it closes,
 * saved or not; `sheet` is drawn by the route. Lets Discover, Liked and the bag offer it without
 * importing the closets feature (routes compose features).
 */
export function useSaveToCloset(): { ask: (product: CardProduct) => Promise<SaveResult>; sheet: ReactElement } {
  const [pending, setPending] = useState<{ product: CardProduct; resolve: (result: SaveResult) => void } | null>(null);
  const ask = useCallback(
    (product: CardProduct) => new Promise<SaveResult>((resolve) => setPending({ product, resolve })),
    [],
  );
  const sheet = (
    <SaveToClosetSheet
      product={pending?.product ?? null}
      onDone={(result) => {
        pending?.resolve(result);
        setPending(null);
      }}
    />
  );
  return { ask, sheet };
}
