import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { colors, fontFamily } from '../../../ui';
import { filterRowChips, materialName, shortPrice, type FilterTab } from '../domain/filterEditing';
import type { FeedFilters } from '../domain/filters';

export interface FilterRowProps {
  filters: FeedFilters;
  /** The filter button opens Filters on its first tab; a chip, on its own. */
  onOpen: (tab?: FilterTab) => void;
  /** A chip's ✕: that filter is cleared at once. */
  onClear: (tab: FilterTab) => void;
}

/**
 * Discover's filter row (design screens "Discover", "FilterApplied"): the filter button with how
 * many kinds of filter are on, a dark chip naming each filter that is on, then the plain chips.
 * The chips scroll sideways when they do not fit.
 */
export function FilterRow({ filters, onOpen, onClear }: FilterRowProps) {
  const { t } = useTranslation();
  const { on, plain } = filterRowChips(filters);

  /** The first pick, and how many more ("Blue +1"). */
  function named(names: readonly string[]): string {
    const [first = ''] = names;
    return names.length > 1 ? t('filters.chip.more', { first, rest: names.length - 1 }) : first;
  }

  function value(tab: FilterTab): string {
    switch (tab) {
      case 'price': {
        const { minPricePaise: low, maxPricePaise: high } = filters;
        if (low !== null && high !== null) {
          return t('filters.price.range', { low: shortPrice(low), high: shortPrice(high) });
        }
        if (high !== null) return t('filters.chip.under', { price: shortPrice(high) });
        return t('filters.price.top', { price: shortPrice(low ?? 0) });
      }
      case 'discount':
        return t('filters.chip.discount', { percent: filters.minDiscountPercent });
      case 'stores':
        return named(filters.stores.map((store) => store.name));
      case 'product':
        return named(filters.categories.map((category) => category.name));
      case 'color':
        return named(filters.colors.map((color) => t(`filters.color.${color}`)));
      case 'material':
        return named(filters.materials.map(materialName));
      case 'location':
        return named(filters.cities);
    }
  }

  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={on.length > 0 ? t('filters.openOn', { count: on.length }) : t('filters.open')}
        onPress={() => onOpen()}
        hitSlop={6}
        style={styles.button}
      >
        <Ionicons name="options-outline" size={18} color={colors.textPrimary} />
        {on.length > 0 ? (
          <View style={styles.badge}>
            <NativeText style={styles.badgeText}>{on.length}</NativeText>
          </View>
        ) : null}
      </Pressable>
      <View style={styles.divider} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {on.map((tab) => {
          const name = t(`filters.tab.${tab}`);
          const text = value(tab);
          return (
            <View key={tab} style={[styles.chip, styles.chipOn]}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('filters.chip.on', { tab: name, value: text })}
                onPress={() => onOpen(tab)}
                hitSlop={{ top: 6, bottom: 6 }}
                style={styles.chipOnLabel}
              >
                <NativeText style={styles.chipOnText}>{text}</NativeText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('filters.chip.clear', { tab: name })}
                onPress={() => onClear(tab)}
                hitSlop={{ top: 6, bottom: 6, right: 4 }}
                style={styles.chipOnClear}
              >
                <Ionicons name="close" size={14} color={colors.textOnBrand} />
              </Pressable>
            </View>
          );
        })}
        {plain.map((tab) => (
          <Pressable
            key={tab}
            accessibilityRole="button"
            accessibilityLabel={t(`filters.tab.${tab}`)}
            onPress={() => onOpen(tab)}
            hitSlop={{ top: 6, bottom: 6 }}
            style={[styles.chip, styles.chipPlain]}
          >
            <NativeText style={styles.chipPlainText}>{t(`filters.tab.${tab}`)}</NativeText>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

// As in the screens: the row padded 4 16 12, 8 between; the button 40 by 32, a white pill at 86%,
// its count an amber 16 circle at the top right, 10/700 navy; a 1 by 20 line after it. Chips are
// 32 high: on, navy with a white 14/700 label and a 12 ✕ (padded 0 12 0 14, 6 between); plain,
// white at 86% with a 14/500 label (padded 0 14). The ✕ is its own tap target, so the 6 between
// is split across the two.
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, paddingLeft: 16, paddingBottom: 12 },
  button: {
    width: 40,
    height: 32,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.86)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -4,
    right: -4,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 4,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: colors.brand, fontFamily: fontFamily.bold, fontSize: 10 },
  divider: { width: 1, height: 20, backgroundColor: 'rgba(17, 17, 17, 0.2)' },
  chips: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingRight: 16 },
  chip: { height: 32, borderRadius: 999, flexDirection: 'row', alignItems: 'center' },
  chipOn: { backgroundColor: colors.brand },
  chipOnLabel: { height: 32, justifyContent: 'center', paddingLeft: 14, paddingRight: 3 },
  chipOnText: { color: colors.textOnBrand, fontFamily: fontFamily.bold, fontSize: 14 },
  chipOnClear: { height: 32, justifyContent: 'center', paddingLeft: 3, paddingRight: 12 },
  chipPlain: { paddingHorizontal: 14, backgroundColor: 'rgba(255, 255, 255, 0.86)' },
  chipPlainText: { color: colors.textPrimary, fontFamily: fontFamily.medium, fontSize: 14 },
});
