import { Pressable, ScrollView, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { fontFamily, makeStyles, Text } from '../../../ui';
import type { FilterSection } from '../domain/filters';

/** A type in the rail: a filter section. The collection is a row of its own above the rail. */
export type FilterRailType = FilterSection;

export interface FilterRailItem {
  section: FilterRailType;
  label: string;
  /** Picks on in this type; a badge shows it when there are any. */
  count: number;
}

export interface FilterRailProps {
  items: readonly FilterRailItem[];
  /** The type whose content fills the right pane. */
  selected: FilterRailType;
  onSelect: (section: FilterRailType) => void;
}

/** The rail is a third of the design's 390 sheet. */
export const RAIL_DP = 120;
const ITEM_DP = 52;
const BAR_DP = 3;
const BADGE_DP = 20;

/**
 * The left rail of the Filters sheet (options book A-SW-12 · 3): one row per filter type on a grey
 * surface, each with a small badge counting its picks when it has any. The chosen type is drawn on
 * the sheet's own background with a navy bar on its left edge. Screen readers hear a tab list: each
 * row is a tab with its selected state, and its name says how many picks are on.
 */
export function FilterRail({ items, selected, onSelect }: FilterRailProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  return (
    <ScrollView
      style={styles.rail}
      accessibilityRole="tablist"
      accessibilityLabel={t('filters.types')}
      testID="filters-rail"
    >
      {items.map((item) => {
        const on = item.section === selected;
        return (
          <Pressable
            key={item.section}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={
              item.count > 0 ? t('filters.typePicked', { name: item.label, count: item.count }) : item.label
            }
            onPress={() => onSelect(item.section)}
            style={({ pressed }) => [styles.item, on && styles.itemOn, pressed && !on && styles.pressed]}
            testID={`filters-rail-${item.section}`}
          >
            {on ? <View style={styles.bar} testID="filters-rail-bar" /> : null}
            <Text
              variant={on ? 'strong' : 'body'}
              color={on ? 'textPrimary' : 'textSecondary'}
              numberOfLines={2}
              style={styles.label}
            >
              {item.label}
            </Text>
            {item.count > 0 ? (
              <View style={styles.badge} testID={`filters-rail-${item.section}-count`}>
                <Text variant="fine" color="textBrand" allowFontScaling={false} style={styles.count}>
                  {item.count}
                </Text>
              </View>
            ) : null}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// As in A-SW-12 · 3: the rail on the soft grey (#F5F5F7; in dark the ink #0E0B09, a step darker than
// the sheet's #1A1512), rows 52 high with the name 16 in, 15/400 grey or 15/600 ink when chosen. The
// chosen row takes the sheet's card colour and a 3 navy bar (amber in dark). The badge is a 20 circle
// in the selected-chip tint with the count 12/600 in navy (paper in dark).
const useStyles = makeStyles((c) => ({
  rail: { width: RAIL_DP, flexGrow: 0, backgroundColor: c.surfaceSoft },
  item: {
    minHeight: ITEM_DP,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingLeft: 16,
    paddingRight: 10,
    paddingVertical: 8,
  },
  itemOn: { backgroundColor: c.card },
  pressed: { opacity: 0.6 },
  bar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: BAR_DP, backgroundColor: c.brand },
  label: { flex: 1 },
  badge: {
    minWidth: BADGE_DP,
    height: BADGE_DP,
    borderRadius: BADGE_DP / 2,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.brandSoft,
  },
  count: { fontFamily: fontFamily.semibold },
}));
