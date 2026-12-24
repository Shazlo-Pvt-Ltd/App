/**
 * What a product card shows, from Core's product alone: photos, brand line, size chips, the rating
 * and the price line, and what adding it to the bag means. Shared by every screen that shows a
 * product (Discover, Liked, the bag). Pure.
 * Prices stay whole paise from Core; the only arithmetic is the discount percentage shown.
 */

export interface CardVariant {
  id: string;
  size?: string | null;
  pricePaise: number;
  mrpPaise: number;
  inStock?: boolean | null;
}

/** Core's Rating. Core sends none under 3 approved reviews. */
export interface CardRating {
  average: number;
  count: number;
}

/**
 * Core's SizeChart: one row per size, one value per column, in `unit`. The columns are lower-case
 * names (waist, hip, chest…); a value the brand left blank is null. `sizeGroup` is tops, bottoms,
 * dresses or jackets.
 */
export interface CardSizeChart {
  sizeGroup: string;
  unit: string;
  columns: readonly string[];
  rows: readonly { size: string; values: readonly (number | null)[] }[];
  /** The brand's own measuring photo, when it sent one. */
  photoUrl?: string | null;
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
  /** No rating row without one. */
  rating?: CardRating | null;
  /** No Size guide without one. Scraped pieces never have a chart. */
  sizeChart?: CardSizeChart | null;
}

/**
 * The sides of a card: the photo, the details on its back (S-12) and the size guide (S-13). Both
 * backs return to the front.
 */
export type CardFace = 'front' | 'details' | 'sizeGuide';

export interface RatingLine {
  /** The average with one decimal, as shown: "4.6". */
  average: string;
  /** How many reviews, exactly (for plurals and screen readers). */
  count: number;
  /** The count as shown: "4k". */
  compactCount: string;
}

export interface SizeOption {
  variantId: string;
  label: string;
  soldOut: boolean;
}

export interface PriceLine {
  pricePaise: number;
  /** Shown struck through, only when there is a discount to show (`discountPercent` is set). */
  mrpPaise: number | null;
  /** Whole percent off, 1 to 99, rounded down; set exactly when `mrpPaise` is. */
  discountPercent: number | null;
}

/** The largest discount shown: a price of a few paise is never "100% off". */
const MAX_DISCOUNT_PERCENT = 99;

/** The photos in Core's order. */
export function photoUrls(product: Pick<CardProduct, 'images'>): string[] {
  return [...product.images].sort((a, b) => a.position - b.position).map((image) => image.url);
}

/** The brand line: the label, or the store when Core has no brand name. */
export function brandLine(product: Pick<CardProduct, 'brandName' | 'vendor'>): string {
  return product.brandName || product.vendor?.name || '';
}

/**
 * A review count as the card shows it: 999, then 1k, 1.1k and 4k, then 13k, then 1.2m. Lower case,
 * which Intl's compact notation is not (en-IN gives "4K" and "1L").
 */
export function compactCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return `${oneDecimal(n / 1000)}k`;
  const thousands = Math.round(n / 1000);
  // 999,600 rounds to 1000k; it reads as 1m.
  if (thousands < 1000) return `${thousands}k`;
  return `${oneDecimal(n / 1_000_000)}m`;
}

/** One decimal, without a trailing ".0". */
function oneDecimal(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '');
}

/** The card's rating row, or null when Core has no rating or no reviews to count. */
export function ratingLine(product: Pick<CardProduct, 'rating'>): RatingLine | null {
  const rating = product.rating;
  if (!rating || rating.count <= 0) return null;
  return { average: rating.average.toFixed(1), count: rating.count, compactCount: compactCount(rating.count) };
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
 *
 * The discount is rounded down, so it never says more than the real saving, and capped at 99%. One
 * under 1% is no discount: the MRP is not struck through for a "0% off".
 */
export function priceLine(product: CardProduct, pickedVariantId: string | null): PriceLine {
  const picked = product.variants.find((variant) => variant.id === pickedVariantId);
  const shown =
    picked ?? product.variants.find((variant) => variant.pricePaise === product.minPricePaise) ?? product.variants[0];
  const pricePaise = shown?.pricePaise ?? product.minPricePaise;
  const mrpPaise = shown?.mrpPaise ?? 0;
  // Whole paise times 100 over whole paise: no fraction to misround (0.29 * 100 is 28.999…).
  const percent = mrpPaise > pricePaise ? Math.floor(((mrpPaise - pricePaise) * 100) / mrpPaise) : 0;
  if (percent < 1) return { pricePaise, mrpPaise: null, discountPercent: null };
  return { pricePaise, mrpPaise, discountPercent: Math.min(percent, MAX_DISCOUNT_PERCENT) };
}

export type BagAction =
  /** Sold elsewhere: open the label's own page. */
  | { kind: 'external'; url: string }
  | { kind: 'add'; variantId: string }
  /** Several sizes and none picked yet. */
  | { kind: 'pick_size' }
  | { kind: 'sold_out' };

/**
 * A shop link the phone may open: https, a dotted host, and no space anywhere. Core's externalUrl is
 * scraped and stored unchecked, and Linking hands any scheme (tel:, intent:, shazlo:) to its app.
 * A pattern, because React Native's URL neither rejects a malformed link nor parses it fully.
 */
const WEB_LINK = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([/?#]\S*)?$/i;

/**
 * What adding this product to the bag does, given the size picked on its card (if any). The one
 * place that reads `externalUrl`: a button names the label's site only when this says `external`.
 */
export function bagActionFor(product: CardProduct, pickedVariantId: string | null): BagAction {
  if (!product.buyable) {
    const url = product.externalUrl;
    return url && WEB_LINK.test(url) ? { kind: 'external', url } : { kind: 'sold_out' };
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
