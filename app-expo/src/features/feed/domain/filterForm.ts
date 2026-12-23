/**
 * The rules of the Filters sheet (S-16): the price slider's bounds and what it sends, the Min and
 * Max fields, the chip lists and their cap, the Shops search, and where a shop goes in FeedFilters.
 * Pure: no React, Expo or Apollo.
 *
 * Prices are whole rupees here, as the slider and the fields show them. FeedFilters and Core keep
 * paise.
 */
import { MAX_PER_LIST, type ColorFamily, type FeedFilters, type OfferedFilters } from './filters';

/** The price slider moves in ₹100 steps. */
export const PRICE_STEP_RUPEES = 100;

const PAISE_PER_RUPEE = 100;

/** The ends of the price slider, in rupees. */
export interface PriceBounds {
  min: number;
  max: number;
}

/** A low and a high price, in rupees. */
export interface PriceSelection {
  low: number;
  high: number;
}

/** A shop offered in Shops: a LABEL's id is its brand, a LOCAL store's its vendor id. */
export interface BrandOption {
  kind: 'LOCAL' | 'LABEL';
  id: string;
  name: string;
  /** Under a local shop's name. Core has no area, so it is the city; null when Core has none. */
  city: string | null;
  /** Its logo, else its first photo; null shows its initial instead. */
  photoUrl: string | null;
}

/** What Filters offers for one collection, as the screen draws it. */
export interface FilterChoices {
  /** Null when nothing in the collection has a price: Price is left out. */
  priceRange: { minPaise: number; maxPaise: number } | null;
  /** Most pieces first, as Core sorts them. */
  categories: readonly { slug: string; name: string }[];
  /** In the design's order, only those present. */
  colors: readonly ColorFamily[];
  /** Fabric names as Core gives them, possibly lower case. */
  materials: readonly { name: string }[];
  /** By name, as Core sorts them. */
  brands: readonly BrandOption[];
}

/** Nothing offered: what the page holds while the options load or after they failed. */
export const NO_CHOICES: FilterChoices = { priceRange: null, categories: [], colors: [], materials: [], brands: [] };

/**
 * The slider's ends for Core's price range, widened to whole steps: the lowest price floored and
 * the highest ceiled to ₹100. A range inside one step still gets one step, so the slider can move.
 * Null when Core has no range.
 */
export function priceBounds(range: FilterChoices['priceRange']): PriceBounds | null {
  if (range === null) return null;
  const stepPaise = PRICE_STEP_RUPEES * PAISE_PER_RUPEE;
  const min = Math.floor(range.minPaise / stepPaise) * PRICE_STEP_RUPEES;
  const max = Math.ceil(range.maxPaise / stepPaise) * PRICE_STEP_RUPEES;
  return { min, max: Math.max(max, min + PRICE_STEP_RUPEES) };
}

function clamp(value: number, bounds: PriceBounds): number {
  return Math.min(Math.max(value, bounds.min), bounds.max);
}

/** Where the thumbs sit for these filters: an unset price at its end, a set one kept inside the bounds. */
export function priceSelection(filters: FeedFilters, bounds: PriceBounds): PriceSelection {
  const high =
    filters.maxPricePaise === null ? bounds.max : clamp(Math.round(filters.maxPricePaise / PAISE_PER_RUPEE), bounds);
  const low =
    filters.minPricePaise === null ? bounds.min : clamp(Math.round(filters.minPricePaise / PAISE_PER_RUPEE), bounds);
  return { low: Math.min(low, high), high };
}

/**
 * The prices to send for a selection. A thumb at its end sends nothing for that end, so the whole
 * range is no filter at all.
 */
export function priceFilter(
  low: number,
  high: number,
  bounds: PriceBounds,
): Pick<FeedFilters, 'minPricePaise' | 'maxPricePaise'> {
  return {
    minPricePaise: low > bounds.min ? low * PAISE_PER_RUPEE : null,
    maxPricePaise: high < bounds.max ? high * PAISE_PER_RUPEE : null,
  };
}

/**
 * The rupees in a price field, from its digits only ('₹3,000' is 3000). Null when it has none. A
 * number too long to hold comes back as Infinity, which the bounds then clamp.
 */
export function parseRupees(text: string): number | null {
  const digits = text.replace(/\D/g, '');
  return digits === '' ? null : Number(digits);
}

/**
 * A fabric's name as a chip shows it: each word starts with a capital ('cotton' is 'Cotton',
 * 'cotton silk' is 'Cotton Silk'). The other letters stay as Core gives them.
 */
export function titleCase(name: string): string {
  return name.replace(/(^|[\s/(-])(.)/g, (_match, before: string, first: string) => before + first.toUpperCase());
}

/**
 * Ticks or unticks a value. Ticking one more than `max` is refused and changes nothing. `same`
 * says when two values are one (fabrics match ignoring case, as Core compares them).
 */
export function toggle<T>(
  list: readonly T[],
  value: T,
  max: number = MAX_PER_LIST,
  same: (a: T, b: T) => boolean = Object.is,
): { list: readonly T[]; refused: boolean } {
  if (list.some((each) => same(each, value))) {
    return { list: list.filter((each) => !same(each, value)), refused: false };
  }
  if (list.length >= max) return { list, refused: true };
  return { list: [...list, value], refused: false };
}

/** Fabric names are one fabric whatever their case. */
export const sameFabric = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** The local shops and the big labels whose name or city holds `search`, ignoring case and spaces at the ends. */
export function matchShops(
  brands: readonly BrandOption[],
  search: string,
): { local: readonly BrandOption[]; labels: readonly BrandOption[] } {
  const needle = search.trim().toLocaleLowerCase('en-IN');
  const matches = (brand: BrandOption): boolean =>
    needle === '' ||
    brand.name.toLocaleLowerCase('en-IN').includes(needle) ||
    (brand.city?.toLocaleLowerCase('en-IN').includes(needle) ?? false);
  const shown = brands.filter(matches);
  return {
    local: shown.filter((brand) => brand.kind === 'LOCAL'),
    labels: shown.filter((brand) => brand.kind === 'LABEL'),
  };
}

/** Whether a shop is ticked: a label among the brands, a local store among the vendor ids. */
export function brandPicked(filters: FeedFilters, brand: Pick<BrandOption, 'kind' | 'id'>): boolean {
  return brand.kind === 'LABEL' ? filters.brands.includes(brand.id) : filters.vendorIds.includes(brand.id);
}

/**
 * Ticks or unticks a shop: a LABEL goes into `brands` (FeedInput.brands), a LOCAL store into
 * `vendorIds`. Each list holds at most MAX_PER_LIST; one more is refused and changes nothing.
 */
export function brandPick(
  filters: FeedFilters,
  brand: Pick<BrandOption, 'kind' | 'id'>,
): { filters: FeedFilters; refused: boolean } {
  const key = brand.kind === 'LABEL' ? 'brands' : 'vendorIds';
  const { list, refused } = toggle(filters[key], brand.id);
  return { filters: refused ? filters : { ...filters, [key]: list }, refused };
}

/** What these choices offer, in the shape `reconcile` takes. */
export function offeredBy(choices: FilterChoices): OfferedFilters {
  return {
    priceRange: choices.priceRange,
    categories: choices.categories.map((category) => category.slug),
    fabrics: choices.materials.map((material) => material.name),
    colors: choices.colors,
    brands: choices.brands.filter((brand) => brand.kind === 'LABEL').map((brand) => brand.id),
    vendorIds: choices.brands.filter((brand) => brand.kind === 'LOCAL').map((brand) => brand.id),
  };
}
