/**
 * What the person asks the feed for (S-16 Filters, S-10/S-11 WOMEN / MEN, S-39 a store's deck), and
 * how it becomes Core's FeedInput. Pure: no React, Expo or Apollo.
 *
 * Discover, Filters and a store's deck share one FeedFilters. A store's deck adds its StoreScope on
 * top, which replaces the person's own brand and store picks.
 */

/** Which clothes the deck shows. 'ALL' sends no gender, so Core shows every collection. */
export type FeedCollection = 'WOMEN' | 'MEN' | 'ALL';

/** Core's ColorFamily. */
export type ColorFamily = 'BLACK' | 'WHITE' | 'BLUE' | 'BEIGE' | 'GREY' | 'GREEN' | 'PINK' | 'MULTICOLOUR';

export interface FeedFilters {
  gender: FeedCollection;
  minPricePaise: number | null;
  maxPricePaise: number | null;
  /** Category slugs. */
  categories: readonly string[];
  /** Fabric names as Core gives them (Core compares them ignoring case). */
  fabrics: readonly string[];
  colors: readonly ColorFamily[];
  /** Big labels (a LABEL store's brand). */
  brands: readonly string[];
  /** Local stores (a LOCAL store's vendor id). */
  vendorIds: readonly string[];
  /** Kept empty and never sent until Core has FeedInput.sizes (core-asks P2 #8). */
  sizes: readonly string[];
}

/** WOMEN, the whole price range, nothing ticked. */
export const DEFAULT_FILTERS: FeedFilters = {
  gender: 'WOMEN',
  minPricePaise: null,
  maxPricePaise: null,
  categories: [],
  fabrics: [],
  colors: [],
  brands: [],
  vendorIds: [],
  sizes: [],
};

/** The store whose deck is open (S-39): a local store by its vendor, or a big label by its brand. */
export type StoreScope =
  { kind: 'LOCAL'; vendorId: string; name: string } | { kind: 'LABEL'; brand: string; name: string };

/**
 * A filter type in the Filters sheet's rail, and the pill in the Discover filters row that opens the
 * sheet on it; 'all' opens the sheet on its first type. 'brand' is the rail's Shops.
 */
export type FilterSection = 'all' | 'brand' | 'price' | 'category' | 'fabric' | 'color' | 'size';

/** Core has no size filter yet (core-asks P2 #8): the size section is neither shown nor sent. */
export const SIZE_FILTER_AVAILABLE = false;

const ALL_SECTIONS: readonly FilterSection[] = ['all', 'brand', 'price', 'category', 'fabric', 'color', 'size'];

/** The sections shown today; a route that opens Filters at a section accepts only these. */
export const FILTER_SECTIONS: readonly FilterSection[] = ALL_SECTIONS.filter(
  (section) => section !== 'size' || SIZE_FILTER_AVAILABLE,
);

/** Core takes at most 20 categories, fabrics, brands and stores each (colours at most 8, all of them). */
export const MAX_PER_LIST = 20;

/** Core's FeedInput, as far as the app sends it. It has no sizes field. */
export interface FeedInputValue {
  gender?: 'WOMEN' | 'MEN' | null;
  minPricePaise?: number | null;
  maxPricePaise?: number | null;
  fabric?: string[] | null;
  categories?: string[] | null;
  colors?: ColorFamily[] | null;
  brands?: string[] | null;
  vendorIds?: string[] | null;
}

/**
 * The FeedInput for these filters, in a store's deck when `store` is given. Empty lists and unset
 * prices are left out, and sizes are never sent. A store's deck asks only for that store: its vendor
 * or brand replaces the person's own brand and store picks.
 */
export function toFeedInput(filters: FeedFilters, store?: StoreScope | null): FeedInputValue {
  const input: FeedInputValue = {};
  if (filters.gender !== 'ALL') input.gender = filters.gender;
  if (filters.minPricePaise !== null) input.minPricePaise = filters.minPricePaise;
  if (filters.maxPricePaise !== null) input.maxPricePaise = filters.maxPricePaise;
  if (filters.categories.length > 0) input.categories = [...filters.categories];
  if (filters.fabrics.length > 0) input.fabric = [...filters.fabrics];
  if (filters.colors.length > 0) input.colors = [...filters.colors];
  if (store) {
    if (store.kind === 'LOCAL') input.vendorIds = [store.vendorId];
    else input.brands = [store.brand];
    return input;
  }
  if (filters.brands.length > 0) input.brands = [...filters.brands];
  if (filters.vendorIds.length > 0) input.vendorIds = [...filters.vendorIds];
  return input;
}

const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * A string that is the same for two inputs with the same meaning: keys and list items sorted, a
 * repeated item counted once, and empty lists and null or missing values left out. The deck reloads
 * only when it changes.
 */
export function feedInputKey(input: FeedInputValue): string {
  const canonical: Record<string, unknown> = {};
  for (const key of Object.keys(input).sort(byCodeUnit)) {
    const value: unknown = input[key as keyof FeedInputValue];
    if (value === null || value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      canonical[key] = [...new Set(value.map(String))].sort(byCodeUnit);
    } else {
      canonical[key] = value;
    }
  }
  return JSON.stringify(canonical);
}

/** The sections with something picked. The collection alone is not a filter, so 'all' never shows. */
export function activeSections(filters: FeedFilters): ReadonlySet<FilterSection> {
  const active = new Set<FilterSection>();
  if (filters.minPricePaise !== null || filters.maxPricePaise !== null) active.add('price');
  if (filters.categories.length > 0) active.add('category');
  if (filters.fabrics.length > 0) active.add('fabric');
  if (filters.colors.length > 0) active.add('color');
  if (filters.brands.length > 0 || filters.vendorIds.length > 0) active.add('brand');
  if (filters.sizes.length > 0) active.add('size');
  return active;
}

/**
 * How many picks are on in one filter type, for its badge in the rail: Price counts 1 when either
 * end is set, Shops counts big labels and local shops together. 'all' counts nothing.
 */
export function pickCount(filters: FeedFilters, section: FilterSection): number {
  switch (section) {
    case 'price':
      return filters.minPricePaise !== null || filters.maxPricePaise !== null ? 1 : 0;
    case 'brand':
      return filters.brands.length + filters.vendorIds.length;
    case 'category':
      return filters.categories.length;
    case 'fabric':
      return filters.fabrics.length;
    case 'color':
      return filters.colors.length;
    case 'size':
      return filters.sizes.length;
    case 'all':
      return 0;
  }
}

/** Anything picked beyond the collection. */
export function isFiltered(filters: FeedFilters): boolean {
  return activeSections(filters).size > 0;
}

/** What Core offers for a collection (feedFilterOptions, and the stores for brands). */
export interface OfferedFilters {
  /** Null when nothing in the collection has a price. */
  priceRange: { minPaise: number; maxPaise: number } | null;
  categories: readonly string[];
  fabrics: readonly string[];
  colors: readonly ColorFamily[];
  brands: readonly string[];
  vendorIds: readonly string[];
}

function kept<T>(picked: readonly T[], keep: (each: T) => boolean): readonly T[] {
  const next = picked.filter(keep);
  return next.length === picked.length ? picked : next;
}

/**
 * The filters with every pick the collection does not offer dropped, after Show changes. Fabrics
 * match ignoring case, as Core compares them. A price outside the new range is cleared, and both
 * prices are when there is no range. Gives back the same object when nothing was dropped.
 */
export function reconcile(filters: FeedFilters, offered: OfferedFilters): FeedFilters {
  const fabricsOffered = new Set(offered.fabrics.map((fabric) => fabric.toLowerCase()));
  const range = offered.priceRange;
  const inRange = (paise: number | null): number | null =>
    paise !== null && range !== null && paise >= range.minPaise && paise <= range.maxPaise ? paise : null;
  const next: FeedFilters = {
    ...filters,
    minPricePaise: inRange(filters.minPricePaise),
    maxPricePaise: inRange(filters.maxPricePaise),
    categories: kept(filters.categories, (slug) => offered.categories.includes(slug)),
    fabrics: kept(filters.fabrics, (fabric) => fabricsOffered.has(fabric.toLowerCase())),
    colors: kept(filters.colors, (color) => offered.colors.includes(color)),
    brands: kept(filters.brands, (brand) => offered.brands.includes(brand)),
    vendorIds: kept(filters.vendorIds, (id) => offered.vendorIds.includes(id)),
  };
  const same = (Object.keys(next) as (keyof FeedFilters)[]).every((key) => next[key] === filters[key]);
  return same ? filters : next;
}
