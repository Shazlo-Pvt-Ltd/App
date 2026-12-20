import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { colors, fontFamily } from '../../../ui';
import { FILTER_TABS, tabCount } from '../domain/filterEditing';
import type { FeedFilters } from '../domain/filters';

export interface FilterRowProps {
  filters: FeedFilters;
  onOpen: () => void;
}

/**
 * Discover's filter row (design screens "Discover", "FilterApplied"): the filter button, with how
 * many kinds of filter are on. The chips beside it come in P5 slice 3.
 */
export function FilterRow({ filters, onOpen }: FilterRowProps) {
  const { t } = useTranslation();
  const on = FILTER_TABS.filter((tab) => tabCount(filters, tab) > 0).length;
  return (
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={on > 0 ? t('filters.openOn', { count: on }) : t('filters.open')}
        onPress={onOpen}
        hitSlop={6}
        style={styles.button}
      >
        <Ionicons name="options-outline" size={18} color={colors.textPrimary} />
        {on > 0 ? (
          <View style={styles.badge}>
            <NativeText style={styles.badgeText}>{on}</NativeText>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

// As in the screens: the row padded 4 16 12; the button 40 by 32, a white pill at 86%; the count
// an amber 16 circle at its top right, 10/700 navy.
const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 4, paddingHorizontal: 16, paddingBottom: 12 },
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
});
