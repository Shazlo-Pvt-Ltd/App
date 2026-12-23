import type { ApolloClient } from '@apollo/client';
import { useQuery } from '@apollo/client/react';
import { useCallback, useMemo } from 'react';

import { toAppError } from '../../../infrastructure/graphql/apolloErrors';
import { graphql } from '../../../infrastructure/graphql/gql';
import type { FeedFilterOptionsQuery, FilterBrandsQuery } from '../../../infrastructure/graphql/gql/graphql';
import { NO_CHOICES, offeredBy, type BrandOption, type FilterChoices } from '../domain/filterForm';
import type { FeedCollection, FeedFilters, OfferedFilters } from '../domain/filters';

/**
 * What the Filters page (S-16) can offer for one collection. Core only offers values some product
 * in that collection's feed has (unisex products count for both), so no choice leads to an empty
 * deck. Facts from Core (shazlo/feed/graphql.py, shazlo/catalog/selectors.py filter_options):
 * - IsAuthenticated, so a guest may ask too.
 * - Rate limited with the feed itself: feed_user 60 a minute and feed_ip 600 a minute. Ask once
 *   when the page opens or Show changes, never per keystroke.
 * - `priceRange` is null when nothing matches.
 * - `categories` are sorted by count, most first.
 * - `colors` come in the design's order (BLACK, WHITE, BLUE, ...), only those present.
 * - `materials` are the top 50 by count, with names as stored, so possibly lower case ("cotton").
 * - `FilterOptions.stores` lists only local vendors with a published brand profile, with no big
 *   labels, so it is not asked for here: the Shops list comes from FILTER_BRANDS instead.
 */
export const FEED_FILTER_OPTIONS = graphql(`
  query FeedFilterOptions($gender: ProductGender) {
    feedFilterOptions(gender: $gender) {
      priceRange {
        minPaise
        maxPaise
      }
      categories {
        slug
        name
        count
      }
      colors
      materials {
        name
        count
      }
    }
  }
`);

/**
 * Every store and label with something in this collection's feed, for the Shops list. A LOCAL
 * card's `vendorId` goes into FeedInput.vendorIds and a LABEL card's `brand` into FeedInput.brands.
 * Its city goes under a local shop's name, and its logo (else its first photo) beside it.
 * Same rate limit as above. StoreCard has no id, so Apollo cannot normalise it and would store the
 * answer whole under the root `stores` field, the same entry the Stores tab's unsearched list uses
 * for that gender (with more fields). Read this with fetchPolicy 'no-cache', so neither overwrites
 * the other.
 */
export const FILTER_BRANDS = graphql(`
  query FilterBrands($gender: ProductGender) {
    stores(gender: $gender, search: "") {
      kind
      vendorId
      brand
      name
      city
      logoUrl
      previewImages
    }
  }
`);

export type FilterOptionsData = FeedFilterOptionsQuery['feedFilterOptions'];

export type FilterBrand = FilterBrandsQuery['stores'][number];

export interface FilterOptionsState {
  /** `failed` covers rate_limited too: the page offers Try again either way. */
  state: 'loading' | 'failed' | 'ready';
  /** The failure was the network: the page says so. */
  offline: boolean;
  /** Empty until ready. The same object until the answers change, so it can be compared by identity. */
  options: FilterChoices;
  /** Asks again for whatever failed. */
  retry: () => void;
}

/**
 * The Shops list for Core's stores: rows without the id their kind needs are left out, and repeats.
 * A local shop's city goes under its name (Core has no area); its photo is its logo, else its first
 * preview photo, else none (the row then shows its initial).
 */
function brandOptions(stores: readonly FilterBrand[]): BrandOption[] {
  const seen = new Set<string>();
  const options: BrandOption[] = [];
  for (const store of stores) {
    const id = store.kind === 'LABEL' ? store.brand : store.vendorId;
    if (!id || seen.has(`${store.kind}:${id}`)) continue;
    seen.add(`${store.kind}:${id}`);
    options.push({
      kind: store.kind,
      id,
      name: store.name,
      city: store.city ?? null,
      photoUrl: store.logoUrl ?? store.previewImages[0] ?? null,
    });
  }
  return options;
}

type Part = 'loading' | 'failed' | 'ready';

function partOf(query: { data?: unknown; loading: boolean; error?: unknown }): Part {
  if (query.data) return 'ready';
  if (query.loading || !query.error) return 'loading';
  return 'failed';
}

/**
 * What Filters (S-16) offers for a collection. The options are read `cache-first`: one call per
 * collection per identity (each identity has its own client and cache), which also keeps Core's
 * feed_user rate limit safe while Show is switched back and forth. The brands are
 * read `no-cache` (see FILTER_BRANDS), and not at all when `withBrands` is false: a store's deck
 * leaves Shops out of the rail, so nothing is asked for it.
 */
export function useFilterOptions(collection: FeedCollection, withBrands = true): FilterOptionsState {
  const gender = collection === 'ALL' ? null : collection;
  const choices = useQuery(FEED_FILTER_OPTIONS, { variables: { gender }, fetchPolicy: 'cache-first' });
  const brands = useQuery(FILTER_BRANDS, { variables: { gender }, fetchPolicy: 'no-cache', skip: !withBrands });

  const choicesPart = partOf(choices);
  const brandsPart: Part = withBrands ? partOf(brands) : 'ready';
  const state: Part =
    choicesPart === 'failed' || brandsPart === 'failed'
      ? 'failed'
      : choicesPart === 'ready' && brandsPart === 'ready'
        ? 'ready'
        : 'loading';

  const choicesData = choices.data?.feedFilterOptions;
  const storesData = withBrands ? brands.data?.stores : undefined;
  const ready = state === 'ready';
  const options = useMemo<FilterChoices>(() => {
    if (!ready || !choicesData) return NO_CHOICES;
    return {
      priceRange: choicesData.priceRange,
      categories: choicesData.categories,
      colors: choicesData.colors,
      materials: choicesData.materials,
      brands: storesData ? brandOptions(storesData) : [],
    };
  }, [ready, choicesData, storesData]);

  const failure = choicesPart === 'failed' ? choices.error : brandsPart === 'failed' ? brands.error : undefined;
  const offline = failure !== undefined && toAppError(failure).kind === 'network';

  const refetchChoices = choices.refetch;
  const refetchBrands = brands.refetch;
  const retry = useCallback(() => {
    if (choicesPart === 'failed') void refetchChoices().catch(() => undefined);
    if (brandsPart === 'failed') void refetchBrands().catch(() => undefined);
  }, [choicesPart, brandsPart, refetchChoices, refetchBrands]);

  return { state, offline, options, retry };
}

/**
 * What the collection of these filters offers, asked outside Filters: after WOMEN or MEN is picked
 * in a deck's top bar, so picks the new collection does not offer can be dropped as Show in Filters
 * drops them (S-16). The options are read `cache-first`, as Filters reads them, so this is the same
 * one call per collection per identity. The brands (`no-cache`, see FILTER_BRANDS) are asked only
 * when a brand or store is picked: with none picked there is nothing of theirs to drop, and the
 * brand lists come back empty. Failures are rethrown as AppError.
 */
export async function fetchOfferedFilters(client: ApolloClient, filters: FeedFilters): Promise<OfferedFilters> {
  const gender = filters.gender === 'ALL' ? null : filters.gender;
  const withBrands = filters.brands.length > 0 || filters.vendorIds.length > 0;
  const [choices, brands] = await Promise.all([
    client.query({ query: FEED_FILTER_OPTIONS, variables: { gender }, fetchPolicy: 'cache-first' }),
    withBrands ? client.query({ query: FILTER_BRANDS, variables: { gender }, fetchPolicy: 'no-cache' }) : null,
  ]).catch((error: unknown) => {
    throw toAppError(error);
  });
  const options = choices.data?.feedFilterOptions;
  if (!options || (withBrands && !brands?.data)) throw new Error('feedFilterOptions returned no data');
  return offeredBy({
    priceRange: options.priceRange,
    categories: options.categories,
    colors: options.colors,
    materials: options.materials,
    brands: brandOptions(brands?.data?.stores ?? []),
  });
}
