import { Pressable, ScrollView, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Icon, makeStyles, Text } from '../../../ui';
import { SIZE_FILTER_AVAILABLE, type FilterSection } from '../domain/filters';

export interface FilterBarProps {
  /** The sections with something picked: their pills take the selected look. */
  active: ReadonlySet<FilterSection>;
  /** Anything picked at all: the Filter button takes the selected look. */
  anyActive: boolean;
  /** A store's deck (S-39): it is one store already, so there is no Shops pill. */
  hideBrand?: boolean;
  /** Opens the Filters sheet (S-16) on a rail type; the Filter button opens it on the first. */
  onOpen: (section: FilterSection) => void;
}

interface PillSpec {
  section: FilterSection;
  label: string;
}

const ROW_DP = 32;
/** The row is 32 high; this makes each control's touch area 48. */
const SLOP_DP = 8;
const PILL_SLOP = { top: SLOP_DP, bottom: SLOP_DP };
/** The Filter button is 40 wide, so it also reaches 4 out on each side. */
const BUTTON_SLOP = { top: SLOP_DP, bottom: SLOP_DP, left: 4, right: 4 };
const BORDER_DP = 1;
const ACTIVE_BORDER_DP = 1.5;
const INSET_DP = 14;
const ICON_DP = 18;

/**
 * The filters row under the Discover top bar (S-10, S-11, S-39): the Filter button, a divider and
 * the Shops, Price, Product and Colour pills, scrolling sideways. Each opens the Filters sheet (S-16)
 * with its type chosen in the rail. The design has no "filter on" look; a pill whose filter is set, and the Filter button
 * when anything is, take the selected-chip look of Filters (decision D2). The Size pill waits for
 * Core's size filter (core-asks P2 #8).
 */
export function FilterBar({ active, anyActive, hideBrand = false, onOpen }: FilterBarProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const pills: PillSpec[] = [
    ...(hideBrand ? [] : [{ section: 'brand' as const, label: t('discover.brand') }]),
    { section: 'price', label: t('discover.price') },
    { section: 'category', label: t('discover.product') },
    { section: 'color', label: t('discover.color') },
    ...(SIZE_FILTER_AVAILABLE ? [{ section: 'size' as const, label: t('discover.size') }] : []),
  ];
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.bar}
      contentContainerStyle={styles.row}
      testID="filter-bar"
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('discover.filters')}
        accessibilityState={{ selected: anyActive }}
        onPress={() => onOpen('all')}
        hitSlop={BUTTON_SLOP}
        style={({ pressed }) => [
          styles.control,
          styles.button,
          anyActive ? styles.active : styles.idle,
          pressed && styles.pressed,
        ]}
        testID="filter-button"
      >
        <Icon name="filter" size={ICON_DP} color={anyActive ? 'textBrand' : 'textPrimary'} testID="filter-icon" />
      </Pressable>
      <View style={styles.divider} testID="filter-divider" />
      {pills.map((pill) => {
        const on = active.has(pill.section);
        return (
          <Pressable
            key={pill.section}
            accessibilityRole="button"
            accessibilityLabel={pill.label}
            accessibilityState={{ selected: on }}
            onPress={() => onOpen(pill.section)}
            hitSlop={PILL_SLOP}
            style={({ pressed }) => [
              styles.control,
              styles.pill,
              on ? styles.active : styles.idle,
              on ? styles.pillActive : styles.pillIdle,
              pressed && styles.pressed,
            ]}
            testID={`filter-pill-${pill.section}`}
          >
            <Text variant="labelMedium" color={on ? 'textBrand' : 'textPrimary'} numberOfLines={1}>
              {pill.label}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// As in the design: the row at y64, 10 under the top bar, 32 high, from x16 with no right inset (the
// last pill runs off the edge), 8 apart. The Filter button 40x32 with the 18 icon centred; the 1x20
// divider centred; each pill 14 in from each side with the 14/500 label. All 16 corners, white at 86%.
// The 1dp border only shows in dark, and the 1.5 navy border of the selected look is drawn inside, so
// the padding gives either back and a pill keeps its width. The scroll view reaches 8 above and below
// the row, because Android takes no touch outside a scroll view: that is where the 48 touch areas
// end. Its negative bottom margin lays what follows out from the row's bottom edge, and it is drawn
// above that so the touch areas under the row stay its own.
const useStyles = makeStyles((c) => ({
  bar: {
    flexGrow: 0,
    flexShrink: 0,
    height: ROW_DP + 2 * SLOP_DP,
    marginTop: 10 - SLOP_DP,
    marginBottom: -SLOP_DP,
    zIndex: 1,
  },
  row: { alignItems: 'center', gap: 8, paddingLeft: 16, paddingVertical: SLOP_DP },
  control: {
    height: ROW_DP,
    borderRadius: ROW_DP / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  button: { width: 40 },
  pill: { flexDirection: 'row' },
  idle: { backgroundColor: c.filterPill, borderWidth: BORDER_DP, borderColor: c.pillBorder },
  active: { backgroundColor: c.brandSoft, borderWidth: ACTIVE_BORDER_DP, borderColor: c.brand },
  pillIdle: { paddingHorizontal: INSET_DP - BORDER_DP },
  pillActive: { paddingHorizontal: INSET_DP - ACTIVE_BORDER_DP },
  pressed: { opacity: 0.6 },
  divider: { width: 1, height: 20, backgroundColor: c.dividerStrong },
}));
