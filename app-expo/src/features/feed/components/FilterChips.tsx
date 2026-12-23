import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Chip, Text, useColors } from '../../../ui';
import type { FilterSection } from '../domain/filters';
import type { FilterRailType } from './FilterRail';

export interface FilterChipOption {
  /** Unique within its filter type. */
  key: string;
  label: string;
  selected: boolean;
}

export interface FilterChipsProps {
  /** The filter type the chips belong to, handed back with each tap. */
  section: FilterSection;
  options: readonly FilterChipOption[];
  onToggle: (section: FilterSection, key: string) => void;
}

/** 6 across and 8 down: rows of 40 chips sit 48 apart, so each chip's 48 touch target meets the next. */
const CHIP_GAP_X_DP = 6;
const CHIP_GAP_Y_DP = 8;

/**
 * A filter type's chips, wrapping in rows in the sheet's right pane (Category, Colour, Fabric): the kit's selected chip
 * (tint, navy border, tick) for a ticked one and the default chip otherwise. Each is a button whose
 * state says whether it is ticked.
 */
export function FilterChips({ section, options, onToggle }: FilterChipsProps) {
  return (
    <View style={styles.chips}>
      {options.map((option) => (
        <Chip
          key={option.key}
          label={option.label}
          kind={option.selected ? 'selected' : 'default'}
          onPress={() => onToggle(section, option.key)}
        />
      ))}
    </View>
  );
}

export interface FilterPaneProps {
  section: FilterRailType;
  /** Options are on their way: a spinner stands where the content goes. */
  loading?: boolean;
  /** A short note under the content, such as the 20-pick limit. */
  note?: string | null;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

/**
 * The right pane of the Filters sheet for one filter type: its content, or a small navy spinner while
 * the options load, and a note under it. The rail names the type, so the pane has no title. Its test
 * id is `filters-pane-<section>`.
 */
export function FilterPane({ section, loading = false, note, style, children }: FilterPaneProps) {
  const { t } = useTranslation();
  const c = useColors();
  return (
    <View style={style} testID={`filters-pane-${section}`}>
      {loading ? (
        <View style={styles.loading}>
          <ActivityIndicator
            color={c.brand}
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel={t('filters.loading')}
          />
        </View>
      ) : (
        children
      )}
      {note ? (
        <Text
          variant="caption"
          color="textSecondary"
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          style={styles.note}
        >
          {note}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', columnGap: CHIP_GAP_X_DP, rowGap: CHIP_GAP_Y_DP },
  // As tall as a row of chips, so the pane moves little when they arrive.
  loading: { minHeight: 40, alignItems: 'flex-start', justifyContent: 'center' },
  note: { marginTop: 8 },
});
