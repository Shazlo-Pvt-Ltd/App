/**
 * What a product card shows, from Core's product alone: photos, brand line, size chips and the
 * price line, and what adding it to the bag means. Shared by every screen that shows a product
 * (Discover, Liked, the bag). Pure.
 * Prices stay whole paise from Core; the only arithmetic is the discount percentage shown.
 */

export interface CardVariant {
  id: string;
  size?: string | null;
  pricePaise: number;
  mrpPaise: number;
  inStock?: boolean | null;
}

export interface CardProduct {
  id: string;
  title: string;
  brandName?: string | null;
  vendor?: { name: string } | null;
  images: readonly { url: string; position: number }[];
  variants: readonly CardVariant[];
  minPricePaise: number;
  buyable: boolean;
  externalUrl?: string | null;
  /** Core's web link to the product, for sharing. No Share button without one. */
  shareUrl?: string | null;
}

export interface SizeOption {
  variantId: string;
  label: string;
  soldOut: boolean;
}

export interface PriceLine {
  pricePaise: number;
  /** Shown struck through, only when above the price. */
  mrpPaise: number | null;
  /** Whole percent off, only when there is a discount. */
  discountPercent: number | null;
}

/** The photos in Core's order. */
export function photoUrls(product: Pick<CardProduct, 'images'>): string[] {
  return [...product.images].sort((a, b) => a.position - b.position).map((image) => image.url);
}

/** The brand line: the label, or the store when Core has no brand name. */
export function brandLine(product: Pick<CardProduct, 'brandName' | 'vendor'>): string {
  return product.brandName || product.vendor?.name || '';
}

/** One chip per sized variant, in Core's order. A variant without a size gets no chip. */
export function sizeOptions(product: CardProduct): SizeOption[] {
  return product.variants.flatMap((variant) =>
    variant.size ? [{ variantId: variant.id, label: variant.size, soldOut: variant.inStock === false }] : [],
  );
}

/**
 * The picked size's price, or else the cheapest variant's (Core's minPricePaise). `inStock` null
 * means Core does not track stock for it, which is not sold out.
 */
export function priceLine(product: CardProduct, pickedVariantId: string | null): PriceLine {
  const picked = product.variants.find((variant) => variant.id === pickedVariantId);
  const shown =
    picked ?? product.variants.find((variant) => variant.pricePaise === product.minPricePaise) ?? product.variants[0];
  const pricePaise = shown?.pricePaise ?? product.minPricePaise;
  const mrpPaise = shown && shown.mrpPaise > pricePaise ? shown.mrpPaise : null;
  const discountPercent = mrpPaise ? Math.round(((mrpPaise - pricePaise) / mrpPaise) * 100) : null;
  return { pricePaise, mrpPaise, discountPercent: discountPercent || null };
}

export type BagAction =
  /** Sold elsewhere: open the label's own page. */
  | { kind: 'external'; url: string }
  | { kind: 'add'; variantId: string }
  /** Several sizes and none picked yet. */
  | { kind: 'pick_size' }
  | { kind: 'sold_out' };

/** What adding this product to the bag does, given the size picked on its card (if any). */
export function bagActionFor(product: CardProduct, pickedVariantId: string | null): BagAction {
  if (!product.buyable) {
    return product.externalUrl ? { kind: 'external', url: product.externalUrl } : { kind: 'sold_out' };
  }
  const available = product.variants.filter((variant) => variant.inStock !== false);
  if (available.length === 0) return { kind: 'sold_out' };
  const picked = available.find((variant) => variant.id === pickedVariantId);
  if (picked) return { kind: 'add', variantId: picked.id };
  // Only a product with no size chip to pick (one variant without a size) is added unasked. A size
  // shown as a chip, even the only one, must be picked: unpicking it means no size.
  const only = product.variants.length === 1 ? available[0] : undefined;
  if (only && !only.size) return { kind: 'add', variantId: only.id };
  return { kind: 'pick_size' };
}
