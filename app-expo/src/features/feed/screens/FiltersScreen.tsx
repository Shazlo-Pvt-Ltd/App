import { useContext, useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native';
import Animated, { SlideInDown } from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, Icon, makeStyles, MIN_TOUCH_TARGET_DP, radii, Text } from '../../../ui';
import { useFilterOptions } from '../api/filterOptions';
import { FilterChips, FilterPane, type FilterChipOption } from '../components/FilterChips';
import { FilterRail, type FilterRailItem, type FilterRailType } from '../components/FilterRail';
import { PriceFilter, type PriceFilterHandle } from '../components/PriceFilter';
import { ShopList } from '../components/ShopList';
import {
  brandPick,
  brandPicked,
  offeredBy,
  priceBounds,
  priceFilter,
  priceSelection,
  sameFabric,
  titleCase,
  toggle,
  type BrandOption,
  type FilterChoices,
} from '../domain/filterForm';
import {
  DEFAULT_FILTERS,
  MAX_PER_LIST,
  pickCount,
  reconcile,
  SIZE_FILTER_AVAILABLE,
  type FeedFilters,
  type FilterSection,
} from '../domain/filters';
import { useFeedFilters } from '../hooks/useFeedFilters';

export interface FiltersScreenProps {
  /** Opens with this type chosen in the rail (a pill in the filters row); 'all' or none chooses the first. */
  initialSection?: FilterSection;
  /**
   * Opened from a store's deck (decision D6): it is one store already and ignores shop picks, so
   * Shops leaves the rail and the shop picks are kept as they are.
   */
  hideBrand?: boolean;
  /** The X, a tap on the dimmed deck, or Android Back: nothing is applied. */
  onClose: () => void;
  /** Show results wrote the filters: back to the deck. */
  onApplied: () => void;
}

/** The filter types whose picks are chips. */
type ChipSection = 'category' | 'fabric' | 'color';
/** The types that can refuse a 21st pick, and show the note under their pane. */
type LimitSection = ChipSection | 'brand';

/** How long the 20-pick note stays under its pane. */
export const LIMIT_NOTE_MS = 3_000;
/** The sheet's top edge sits this far below the safe area, so the dimmed deck shows above it. */
const SHEET_GAP_DP = 32;
const SHEET_IN_MS = 250;
/** The X: a 36 grey circle in a 48 box. */
const CLOSE_DP = 36;

/**
 * The rail's order, the book's (A-SW-12 · 3): Size, Price, Shops, Category, Colour, Fabric. Size waits
 * for Core. The collection is not in the rail: it is its own row across the sheet (the user's request).
 */
const RAIL_ORDER: readonly FilterRailType[] = [
  ...(SIZE_FILTER_AVAILABLE ? ['size' as const] : []),
  'price',
  'brand',
  'category',
  'color',
  'fabric',
];

/**
 * What a collection's options let the draft keep. With Shops left out nothing is offered for it, yet
 * its picks are kept as they are: a store's deck ignores them, and they are not the person's to lose here.
 */
function offeredFor(choices: FilterChoices, draft: FeedFilters, hideBrand: boolean) {
  const offered = offeredBy(choices);
  return hideBrand ? { ...offered, brands: draft.brands, vendorIds: draft.vendorIds } : offered;
}

/**
 * Filters (S-16) as the user chose it on 2026-12-22: options book A-SW-12 · 3, "Sheet with a side
 * rail". A tall sheet over the dimmed deck: the title and an X, a rail of filter types on the left
 * (each counting its picks), the chosen type's content on the right, and Clear all with Show results
 * pinned at the bottom. The collection is not in the sheet: by the user's request (2026-12-22) only
 * the deck's top bar chooses it, WOMEN or MEN. The sheet offers what that collection has.
 *
 * The sheet works on a draft copied from the shared filters when it opens; nothing reaches the deck
 * until Show results. Picks the collection's options do not offer are dropped when they arrive. Clear
 * all clears every pick (the collection is not the sheet's to change). While the options cannot load,
 * the rail is empty and the pane shows the error with Try again.
 * The X, a tap on the dimmed deck and Back close without applying. Guests may use every filter.
 */
export function FiltersScreen({ initialSection, hideBrand = false, onClose, onApplied }: FiltersScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const insets = useContext(SafeAreaInsetsContext);
  const { filters, store } = useFeedFilters();
  const [draft, setDraft] = useState<FeedFilters>(filters);
  const options = useFilterOptions(draft.gender, !hideBrand);
  const choices = options.options;
  const ready = options.state === 'ready';
  const loading = options.state === 'loading';

  // Once a collection's options arrive, picks it does not offer drop and a price outside its range
  // clears, before anything is drawn with them.
  const [reconciledWith, setReconciledWith] = useState<FilterChoices | null>(null);
  if (ready && reconciledWith !== choices) {
    setReconciledWith(choices);
    setDraft((current) => reconcile(current, offeredFor(choices, current, hideBrand)));
  }

  // 'all' is no type of its own: the first in the rail is chosen.
  const [chosen, setChosen] = useState<FilterRailType | undefined>(
    initialSection === 'all' ? undefined : initialSection,
  );
  const failed = options.state === 'failed';

  // The 20-pick note, under the pane that refused a pick.
  const [limitIn, setLimitIn] = useState<LimitSection | null>(null);
  const limitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (limitTimer.current) clearTimeout(limitTimer.current);
    },
    [],
  );
  // Price, so Show results can settle a field still being typed in.
  const price = useRef<PriceFilterHandle>(null);

  function refused(section: LimitSection): void {
    if (limitTimer.current) clearTimeout(limitTimer.current);
    setLimitIn(section);
    limitTimer.current = setTimeout(() => setLimitIn(null), LIMIT_NOTE_MS);
  }

  /** Ticks or unticks a chip; a 21st in one list is refused and the note shows under its pane. */
  function tick<T>(
    section: ChipSection,
    list: readonly T[],
    value: T,
    apply: (current: FeedFilters, list: readonly T[]) => FeedFilters,
    same?: (a: T, b: T) => boolean,
  ): void {
    const result = toggle(list, value, MAX_PER_LIST, same);
    if (result.refused) refused(section);
    else setDraft((current) => apply(current, result.list));
  }

  function pickShop(shop: BrandOption): void {
    const result = brandPick(draft, shop);
    if (result.refused) refused('brand');
    else setDraft(result.filters);
  }

  function clearAll(): void {
    if (limitTimer.current) clearTimeout(limitTimer.current);
    setLimitIn(null);
    setDraft((current) => ({
      ...DEFAULT_FILTERS,
      gender: current.gender,
      // Left out of the rail here, so not the person's to clear.
      ...(hideBrand ? { brands: current.brands, vendorIds: current.vendorIds } : {}),
    }));
  }

  const bounds = priceBounds(choices.priceRange);
  const selection = bounds ? priceSelection(draft, bounds) : null;

  function showResults(): void {
    // Show results does not take the focus, so a price field may still hold digits being typed:
    // they count as leaving the field would count them, never as the last price that fitted.
    const typed = price.current?.settledPrices() ?? null;
    store.setFilters(typed && bounds ? { ...draft, ...priceFilter(typed.low, typed.high, bounds) } : draft);
    onApplied();
  }

  /** A chip was tapped: its type says which list its key belongs to. */
  function toggleChip(section: FilterSection, key: string): void {
    switch (section) {
      case 'category':
        tick('category', draft.categories, key, (current, categories) => ({ ...current, categories }));
        return;
      case 'fabric':
        // Sent as Core names it; Core compares fabrics ignoring case.
        tick('fabric', draft.fabrics, key, (current, fabrics) => ({ ...current, fabrics }), sameFabric);
        return;
      case 'color': {
        const color = choices.colors.find((each) => each === key);
        if (color) tick('color', draft.colors, color, (current, colors) => ({ ...current, colors }));
        return;
      }
      default:
        return;
    }
  }

  const chips: Record<ChipSection, FilterChipOption[]> = {
    category: choices.categories.map((category) => ({
      key: category.slug,
      label: category.name,
      selected: draft.categories.includes(category.slug),
    })),
    fabric: choices.materials.map((material) => ({
      key: material.name,
      label: titleCase(material.name),
      selected: draft.fabrics.some((fabric) => sameFabric(fabric, material.name)),
    })),
    color: choices.colors.map((color) => ({
      key: color,
      label: t(`filters.colors.${color}`, { defaultValue: titleCase(color.toLowerCase()) }),
      selected: draft.colors.includes(color),
    })),
  };

  /**
   * Whether a type has anything to offer. While the options load every type waits in the rail; when
   * they cannot load, the rail is empty.
   */
  function offers(section: FilterRailType): boolean {
    if (failed) return false;
    if (loading) return section !== 'brand' || !hideBrand;
    switch (section) {
      case 'price':
        return bounds !== null && selection !== null;
      case 'brand':
        return !hideBrand && choices.brands.length > 0;
      case 'category':
      case 'fabric':
      case 'color':
        return chips[section].length > 0;
      default:
        return false;
    }
  }

  const railLabels: Partial<Record<FilterRailType, string>> = {
    size: t('filters.size'),
    price: t('filters.price'),
    brand: t('filters.shops'),
    category: t('filters.category'),
    color: t('filters.color'),
    fabric: t('filters.fabric'),
  };
  const rail: FilterRailItem[] = RAIL_ORDER.filter(offers).map((section) => ({
    section,
    label: railLabels[section] ?? section,
    count: pickCount(draft, section),
  }));
  // A type with nothing to offer falls back to the first in the rail.
  const selected = rail.find((item) => item.section === chosen)?.section ?? rail[0]?.section ?? null;

  function pane(section: FilterRailType) {
    const note = limitIn === section ? t('filters.limit', { max: MAX_PER_LIST }) : null;
    switch (section) {
      case 'price':
        return (
          <FilterPane section="price" loading={loading} style={styles.pricePane}>
            {bounds && selection ? (
              <PriceFilter
                ref={price}
                bounds={bounds}
                low={selection.low}
                high={selection.high}
                onChange={(low, high) => setDraft((current) => ({ ...current, ...priceFilter(low, high, bounds) }))}
              />
            ) : null}
          </FilterPane>
        );
      case 'brand':
        return (
          <FilterPane section="brand" loading={loading} note={note}>
            <ShopList shops={choices.brands} picked={(shop) => brandPicked(draft, shop)} onToggle={pickShop} />
          </FilterPane>
        );
      case 'category':
      case 'fabric':
      case 'color':
        return (
          <FilterPane section={section} loading={loading} note={note}>
            <FilterChips section={section} options={chips[section]} onToggle={toggleChip} />
          </FilterPane>
        );
      default:
        return null;
    }
  }

  return (
    <View style={styles.root} testID="filters-screen">
      <Pressable
        style={styles.scrim}
        onPress={onClose}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID="filters-scrim"
      />
      {/* Its own padding is the keyboard's height, so the shop search stays above the keyboard. */}
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.frame, { paddingTop: (insets?.top ?? 0) + SHEET_GAP_DP }]}
      >
        <Animated.View
          entering={SlideInDown.duration(SHEET_IN_MS)}
          style={styles.sheet}
          accessibilityViewIsModal
          testID="filters-sheet"
        >
          <View style={styles.grabber} />
          <View style={styles.header}>
            <Text variant="pageTitle" accessibilityRole="header" style={styles.title}>
              {t('filters.title')}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('filters.close')}
              onPress={onClose}
              style={styles.closeBox}
              testID="filters-close"
            >
              {({ pressed }) => (
                <View style={[styles.close, pressed && styles.pressed]}>
                  <Icon name="x" size={20} color="textPrimary" />
                </View>
              )}
            </Pressable>
          </View>
          <View style={styles.body}>
            {selected ? <FilterRail items={rail} selected={selected} onSelect={setChosen} /> : null}
            <ScrollView
              key={selected ?? 'none'}
              style={styles.pane}
              contentContainerStyle={styles.paneContent}
              keyboardShouldPersistTaps="handled"
              // Busy while the options load: the types wait for them.
              accessibilityState={{ busy: loading }}
              testID="filters-pane"
            >
              {selected ? pane(selected) : null}
              {failed ? (
                <View style={styles.failed}>
                  <Text variant="body" color="textSecondary" accessibilityLiveRegion="polite">
                    {options.offline ? t('filters.offline') : t('filters.failed')}
                  </Text>
                  <Button label={t('filters.tryAgain')} variant="secondary" size="medium" hug onPress={options.retry} />
                </View>
              ) : null}
            </ScrollView>
          </View>
          {/* Pinned: the pane scrolls under this strip. */}
          <View style={[styles.footer, { paddingBottom: 12 + (insets?.bottom ?? 0) }]} testID="filters-footer">
            <Button label={t('filters.clearAll')} variant="secondary" hug onPress={clearAll} />
            <Button label={t('filters.showResults')} onPress={showResults} style={styles.apply} />
          </View>
        </Animated.View>
      </KeyboardAvoidingView>
    </View>
  );
}

// As in A-SW-12 · 3: the sheet white (#1A1512 in dark) with 24 top corners and the 40 by 5 grabber 10
// from its top, over the 45% scrim (60% in dark). The title 22/700 16 in, the X a 36 grey circle
// (#F2F2F4; #241D19 in dark) 16 from the right, a hairline under the header and over the footer.
// The footer: Clear all outlined, hugging its label, then Show results filling the rest, 12 apart.
const useStyles = makeStyles((c) => ({
  root: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.scrim },
  // Taps above the sheet fall through to the scrim.
  frame: { flex: 1, justifyContent: 'flex-end', pointerEvents: 'box-none' },
  sheet: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: c.card,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: c.sheetHandle },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 16 - (MIN_TOUCH_TARGET_DP - CLOSE_DP) / 2,
    paddingTop: 4,
    paddingBottom: 6,
  },
  title: { flex: 1 },
  closeBox: {
    width: MIN_TOUCH_TARGET_DP,
    height: MIN_TOUCH_TARGET_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  close: {
    width: CLOSE_DP,
    height: CLOSE_DP,
    borderRadius: CLOSE_DP / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
  },
  pressed: { opacity: 0.6 },
  body: { flex: 1, flexDirection: 'row', borderTopWidth: 1, borderTopColor: c.border },
  pane: { flex: 1 },
  paneContent: { paddingTop: 12, paddingHorizontal: 12, paddingBottom: 24 },
  // The slider reaches 10.5 above its row (it was drawn under a title); this gives it the room back.
  pricePane: { paddingTop: 12 },
  // In the pane, while the options cannot load.
  failed: { gap: 12, alignItems: 'flex-start', paddingTop: 16 },
  footer: {
    flexDirection: 'row',
    gap: 12,
    paddingTop: 12,
    paddingHorizontal: 16,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.card,
  },
  apply: { flex: 1 },
}));
