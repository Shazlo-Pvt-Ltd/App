/**
 * The feed's filters (design screens "Filters" and "FilterApplied"; P5 plan, stage 1), and how
 * they become Core's `FeedInput`. Pure: storing them and asking Core are elsewhere.
 *
 * Core's rules (shazlo/catalog/selectors.py `product_list`, shazlo/feed/services.py
 * `_validate_filters`): several choices in one filter mean "any of these", different filters all
 * must match. Core refuses a price below zero or a lowest price above the highest, a discount
 * outside 1% to 99%, and more than 20 cities or 20 labels; the app never sends those.
 */
import type { ColorFamily, FeedInput, ProductGender } from '../../../infrastructure/graphql/gql/graphql';

/** A store picked in the Stores filter: a local store by its vendor id, a big label by its name. */
export type StorePick =
  { kind: 'LOCAL'; vendorId: string; name: string } | { kind: 'LABEL'; brand: string; name: string };

/** A product type, by Core's slug, with its name to show. */
export interface CategoryPick {
  slug: string;
  name: string;
}

export interface FeedFilters {
  /** Null: no lower end. */
  minPricePaise: number | null;
  /** Null: no upper end. */
  maxPricePaise: number | null;
  /** "20% off or more"; null: any. */
  minDiscountPercent: number | null;
  stores: readonly StorePick[];
  categories: readonly CategoryPick[];
  colors: readonly ColorFamily[];
  materials: readonly string[];
  cities: readonly string[];
}

export const NO_FILTERS: FeedFilters = {
  minPricePaise: null,
  maxPricePaise: null,
  minDiscountPercent: null,
  stores: [],
  categories: [],
  colors: [],
  materials: [],
  cities: [],
};

/** Core's limits (shazlo/feed/services.py). */
export const MAX_CITIES = 20;
export const MAX_LABELS = 20;
const MIN_DISCOUNT = 1;
const MAX_DISCOUNT = 99;

const COLOR_FAMILIES: readonly ColorFamily[] = [
  'BLACK',
  'WHITE',
  'BLUE',
  'BEIGE',
  'GREY',
  'GREEN',
  'PINK',
  'MULTICOLOUR',
];

/** What `feed` is asked for: the collection and the filters that are on, nothing else. */
export function toFeedInput(gender: ProductGender, filters: FeedFilters): FeedInput {
  const input: FeedInput = { gender };
  if (filters.minPricePaise !== null) input.minPricePaise = filters.minPricePaise;
  if (filters.maxPricePaise !== null) input.maxPricePaise = filters.maxPricePaise;
  if (filters.minDiscountPercent !== null) input.minDiscountPercent = filters.minDiscountPercent;
  const vendorIds = filters.stores.flatMap((store) => (store.kind === 'LOCAL' ? [store.vendorId] : []));
  const brands = filters.stores.flatMap((store) => (store.kind === 'LABEL' ? [store.brand] : []));
  if (vendorIds.length > 0) input.vendorIds = vendorIds;
  if (brands.length > 0) input.brands = brands;
  if (filters.categories.length > 0) input.categories = filters.categories.map((category) => category.slug);
  if (filters.colors.length > 0) input.colors = [...filters.colors];
  if (filters.materials.length > 0) input.fabric = [...filters.materials];
  if (filters.cities.length > 0) input.cities = [...filters.cities];
  return input;
}

/** The same text for the same request, whatever order its choices were picked in. */
export function feedInputKey(input: FeedInput): string {
  const sorted = Object.entries(input)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([field, value]) => [field, Array.isArray(value) ? [...(value as string[])].sort() : value] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify(sorted);
}

/**
 * Filters read back from storage, keeping only what Core would accept. Anything else (an older
 * shape, a value edited by hand) is dropped, never sent.
 */
export function readFilters(raw: unknown): FeedFilters {
  if (!isRecord(raw)) return NO_FILTERS;
  let minPricePaise = price(raw.minPricePaise);
  let maxPricePaise = price(raw.maxPricePaise);
  if (minPricePaise !== null && maxPricePaise !== null && minPricePaise > maxPricePaise) {
    minPricePaise = null;
    maxPricePaise = null;
  }
  const discount = raw.minDiscountPercent;
  const minDiscountPercent =
    Number.isInteger(discount) && (discount as number) >= MIN_DISCOUNT && (discount as number) <= MAX_DISCOUNT
      ? (discount as number)
      : null;

  const stores = unique(list(raw.stores).flatMap(storePick), storeKey);
  const locals = stores.filter((store) => store.kind === 'LOCAL');
  const labels = stores.filter((store) => store.kind === 'LABEL').slice(0, MAX_LABELS);

  return {
    minPricePaise,
    maxPricePaise,
    minDiscountPercent,
    stores: [...locals, ...labels],
    categories: unique(list(raw.categories).flatMap(categoryPick), (category) => category.slug),
    colors: unique(
      list(raw.colors).filter((color): color is ColorFamily => COLOR_FAMILIES.includes(color as ColorFamily)),
      (color) => color,
    ),
    materials: unique(list(raw.materials).filter(isText), (material) => material),
    cities: unique(list(raw.cities).filter(isText), (city) => city).slice(0, MAX_CITIES),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function price(value: unknown): number | null {
  return Number.isInteger(value) && (value as number) >= 0 ? (value as number) : null;
}

function storePick(value: unknown): StorePick[] {
  if (!isRecord(value) || !isText(value.name)) return [];
  if (value.kind === 'LOCAL' && isText(value.vendorId)) {
    return [{ kind: 'LOCAL', vendorId: value.vendorId, name: value.name }];
  }
  if (value.kind === 'LABEL' && isText(value.brand)) return [{ kind: 'LABEL', brand: value.brand, name: value.name }];
  return [];
}

function storeKey(store: StorePick): string {
  return store.kind === 'LOCAL' ? `local:${store.vendorId}` : `label:${store.brand.toLowerCase()}`;
}

function categoryPick(value: unknown): CategoryPick[] {
  return isRecord(value) && isText(value.slug) && isText(value.name) ? [{ slug: value.slug, name: value.name }] : [];
}

function unique<T>(items: readonly T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
