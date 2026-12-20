/**
 * Editing filters on the Filters screen (design screen "Filters"): the count on each tab, picking
 * and unpicking with Core's limits, and the price slider's arithmetic. Pure.
 */
import { MAX_CITIES, MAX_LABELS, type FeedFilters, type StorePick } from './filters';

export type FilterTab = 'price' | 'discount' | 'stores' | 'product' | 'color' | 'material' | 'location';

/** The tabs in the design's order. */
export const FILTER_TABS: readonly FilterTab[] = [
  'price',
  'discount',
  'stores',
  'product',
  'color',
  'material',
  'location',
];

/** The design's discount choices: "10% off or more" and so on. */
export const DISCOUNT_STEPS: readonly number[] = [10, 20, 30, 40, 50];

/** The slider moves in ₹100 steps; a screen reader's swipe moves it ₹500. */
export const PRICE_STEP_PAISE = 10_000;
export const PRICE_ACCESSIBLE_STEP_PAISE = 50_000;
const PRICE_TOP_ROUNDING_PAISE = 100_000;
/** When Core has no price range yet: the design's ₹5,000+. */
const PRICE_TOP_DEFAULT_PAISE = 500_000;

/** The number on a tab: one for a price or a discount, else how many are picked. */
export function tabCount(filters: FeedFilters, tab: FilterTab): number {
  switch (tab) {
    case 'price':
      return filters.minPricePaise !== null || filters.maxPricePaise !== null ? 1 : 0;
    case 'discount':
      return filters.minDiscountPercent !== null ? 1 : 0;
    case 'stores':
      return filters.stores.length;
    case 'product':
      return filters.categories.length;
    case 'color':
      return filters.colors.length;
    case 'material':
      return filters.materials.length;
    case 'location':
      return filters.cities.length;
  }
}

function sameStore(a: StorePick, b: StorePick): boolean {
  return a.kind === 'LOCAL' && b.kind === 'LOCAL'
    ? a.vendorId === b.vendorId
    : a.kind === 'LABEL' && b.kind === 'LABEL' && a.brand.toLowerCase() === b.brand.toLowerCase();
}

/** Ticks or unticks a store; 'limit' when it would be Core's 21st big label. */
export function toggleStore(filters: FeedFilters, store: StorePick): FeedFilters | 'limit' {
  if (filters.stores.some((picked) => sameStore(picked, store))) {
    return { ...filters, stores: filters.stores.filter((picked) => !sameStore(picked, store)) };
  }
  const labels = filters.stores.filter((picked) => picked.kind === 'LABEL').length;
  if (store.kind === 'LABEL' && labels >= MAX_LABELS) return 'limit';
  return { ...filters, stores: [...filters.stores, store] };
}

/** Ticks or unticks a city; 'limit' when it would be Core's 21st. */
export function toggleCity(filters: FeedFilters, city: string): FeedFilters | 'limit' {
  if (filters.cities.includes(city)) return { ...filters, cities: filters.cities.filter((c) => c !== city) };
  if (filters.cities.length >= MAX_CITIES) return 'limit';
  return { ...filters, cities: [...filters.cities, city] };
}

/** Ticks or unticks one of a plain list's values. */
export function toggleIn<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/** The slider's top: Core's highest price rounded up to the next ₹1,000 (at least ₹1,000). */
export function priceTop(maxPaise: number | null | undefined): number {
  if (maxPaise === null || maxPaise === undefined) return PRICE_TOP_DEFAULT_PAISE;
  return Math.max(PRICE_TOP_ROUNDING_PAISE, Math.ceil(maxPaise / PRICE_TOP_ROUNDING_PAISE) * PRICE_TOP_ROUNDING_PAISE);
}

/** A typed price, in whole rupees with or without ₹ and commas; null for nothing readable. */
export function paiseFromInput(text: string): number | null {
  const digits = text.replace(/[₹,\s]/g, '');
  if (!/^\d+$/.test(digits)) return null;
  return Number(digits) * 100;
}

/**
 * Sets the price from the slider's two ends (in either order). The bottom end means no lowest
 * price and the top end no highest, so "₹0 – ₹5,000+" is no price filter at all.
 */
export function setPrice(filters: FeedFilters, a: number, b: number, top: number): FeedFilters {
  const low = Math.max(0, Math.min(a, b));
  const high = Math.max(a, b);
  return {
    ...filters,
    minPricePaise: low <= 0 ? null : low,
    maxPricePaise: high >= top ? null : high,
  };
}
