import { useQuery } from '@apollo/client/react';
import { useCallback, useMemo } from 'react';

import { graphql } from '../../../infrastructure/graphql/gql';
import type { BagSizesQuery } from '../../../infrastructure/graphql/gql/graphql';

/**
 * Every size of each bag line's piece, for the size chips on My Bag (S-28), and whether the piece
 * has a size chart. A query of its own, so the BagCart fragment that every cart operation returns
 * stays small (an add to bag from Discover does not bring back every size of every line).
 *
 * The size chart takes the same fields as every other card query. It has no id, so Apollo keeps it
 * inside the product, and a smaller selection here would replace the full chart the cards read.
 */
export const BAG_SIZES = graphql(`
  query BagSizes {
    cart {
      lines {
        id
        product {
          id
          variants {
            id
            size
            inStock
            pricePaise
            mrpPaise
          }
          sizeChart {
            sizeGroup
            unit
            columns
            rows {
              size
              values
            }
            photoUrl
          }
        }
      }
    }
  }
`);

type SizesLine = BagSizesQuery['cart']['lines'][number];
export type BagSizeVariant = SizesLine['product']['variants'][number];

export interface LineSizes {
  /** Every variant of the line's piece, in Core's order. */
  variants: readonly BagSizeVariant[];
  /** The piece has a size chart, so the line offers Size guide. */
  hasSizeChart: boolean;
}

/**
 * The sizes of each line, by line id. `cache-and-network`: shown at once, stock checked on the
 * network. A line whose piece is not known yet (just added from Discover) has no entry until Core
 * answers: its card shows without chips meanwhile, and the bag itself never waits for this.
 */
export function useBagSizes(): { sizes: ReadonlyMap<string, LineSizes>; refresh: () => void } {
  const { data, previousData, refetch } = useQuery(BAG_SIZES, { fetchPolicy: 'cache-and-network' });
  // While the cache misses a new line's sizes, Apollo asks Core again and gives no data: the
  // previous answer keeps the chips of the other lines on screen.
  const lines = (data ?? previousData)?.cart.lines;
  const sizes = useMemo(
    () =>
      new Map(
        (lines ?? []).map((line) => [
          line.id,
          { variants: line.product.variants, hasSizeChart: line.product.sizeChart != null },
        ]),
      ),
    [lines],
  );
  const refresh = useCallback(() => void refetch().catch(() => undefined), [refetch]);
  return { sizes, refresh };
}
