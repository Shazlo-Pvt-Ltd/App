/**
 * Editing filters on the Filters screen (design screen "Filters") and Discover's filter row
 * (design screen "FilterApplied"): the count on each tab, picking and unpicking with Core's
 * limits, the price slider's arithmetic, and which chips the row shows. Pure.
 */
import { formatPaise } from '../../../lib/money';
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

/** The plain chips on Discover's filter row, in the design's order; Discount and Material have none. */
const PLAIN_CHIPS: readonly FilterTab[] = ['stores', 'price', 'product', 'color', 'location'];

/** The slider moves in ₹100 steps; a screen reader's swipe moves it ₹500. */
export const PRICE_STEP_PAISE = 10_000;
const THOUSAND_RUPEES_PAISE = 100_000;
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

/**
 * Discover's filter row: a chip for each filter that is on, in the tabs' order, then the plain
 * chips for those that are not (design screens "Discover" and "FilterApplied").
 */
export function filterRowChips(filters: FeedFilters): { on: FilterTab[]; plain: FilterTab[] } {
  const on = FILTER_TABS.filter((tab) => tabCount(filters, tab) > 0);
  return { on, plain: PLAIN_CHIPS.filter((tab) => !on.includes(tab)) };
}

/** The filters without one tab's, as a chip's ✕ leaves them. */
export function clearTab(filters: FeedFilters, tab: FilterTab): FeedFilters {
  switch (tab) {
    case 'price':
      return { ...filters, minPricePaise: null, maxPricePaise: null };
    case 'discount':
      return { ...filters, minDiscountPercent: null };
    case 'stores':
      return { ...filters, stores: [] };
    case 'product':
      return { ...filters, categories: [] };
    case 'color':
      return { ...filters, colors: [] };
    case 'material':
      return { ...filters, materials: [] };
    case 'location':
      return { ...filters, cities: [] };
  }
}

/** A price as short as a chip needs it: "₹3k", "₹2.5k"; anything not a whole ₹100 in full. */
export function shortPrice(paise: number): string {
  if (paise >= THOUSAND_RUPEES_PAISE && paise % PRICE_STEP_PAISE === 0) return `₹${paise / THOUSAND_RUPEES_PAISE}k`;
  return formatPaise(paise);
}

/** Core sends materials as it matches them, in lower case ("cotton"); shown "Cotton". */
export function materialName(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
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
