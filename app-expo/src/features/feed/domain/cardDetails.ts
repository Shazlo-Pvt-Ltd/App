/**
 * What an up-swipe on a card means, from Core's product alone. Pure. What the card shows is in
 * the ui layer's productDisplay, shared with the other screens that show products.
 */
import type { CardProduct } from '../../../ui';

export type UpSwipe =
  /** Sold elsewhere: open the label's own page. */
  | { kind: 'external'; url: string }
  | { kind: 'add'; variantId: string }
  /** Several sizes and none picked yet. */
  | { kind: 'pick_size' }
  | { kind: 'sold_out' };

/** What swiping this card up does, given the size picked on it (if any). */
export function upSwipeFor(product: CardProduct, pickedVariantId: string | null): UpSwipe {
  if (!product.buyable) {
    return product.externalUrl ? { kind: 'external', url: product.externalUrl } : { kind: 'sold_out' };
  }
  const available = product.variants.filter((variant) => variant.inStock !== false);
  if (available.length === 0) return { kind: 'sold_out' };
  const picked = available.find((variant) => variant.id === pickedVariantId);
  if (picked) return { kind: 'add', variantId: picked.id };
  if (product.variants.length === 1 && available[0]) return { kind: 'add', variantId: available[0].id };
  return { kind: 'pick_size' };
}
