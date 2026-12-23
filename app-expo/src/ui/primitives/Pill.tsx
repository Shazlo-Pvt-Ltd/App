import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useColors } from '../theme';
import { fontFamily, type ColorToken } from '../tokens';
import { KitOrIonicon, type IconName, type IoniconName } from './Icon';
import { Text } from './Text';

/**
 * The status and role pills' colours (fill / label and icon):
 * - `neutral`: grey / ink (Placed, Cancelled, Editor).
 * - `shipped`: pale blue / blue (Shipped).
 * - `brand`: tint / navy (Delivered, Default, Owner).
 * - `viewer`: pale gold / brown (Viewer).
 *
 * In dark every fill is #241D19 and only the label keeps its hue (S-35, S-26).
 * - `return`: pale rust / brown (Return requested, Returned, Refunded).
 * - `danger`: pale red / red (Not included).
 */
export type PillTone = 'neutral' | 'shipped' | 'brand' | 'viewer' | 'return' | 'danger';

export interface PillProps {
  label: string;
  tone?: PillTone;
  /** A kit icon or any Ionicons glyph, 13 before the label. */
  icon?: IconName | IoniconName;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}

const TONES: Record<PillTone, { fill: ColorToken; label: ColorToken }> = {
  neutral: { fill: 'surface', label: 'textPrimary' },
  shipped: { fill: 'shippedSoft', label: 'shippedText' },
  brand: { fill: 'brandSoft', label: 'textBrand' },
  // viewerSoft is the coin halo; the pill has its own fill.
  viewer: { fill: 'viewerPill', label: 'viewerText' },
  return: { fill: 'returnSoft', label: 'returnText' },
  danger: { fill: 'soldOutSoft', label: 'soldOutText' },
};

const HEIGHT_DP = 22;
const ICON_DP = 13;

/**
 * The kit's pill: 22 high, fully rounded, a 13/600 label 9 in from each side. No border in either
 * theme: the dark boards draw status and role pills without a stroke (S-35, S-36); only the filter
 * pills, which are not this component, gain one in dark.
 */
export function Pill({ label, tone = 'neutral', icon, testID, style }: PillProps) {
  const c = useColors();
  const colours = TONES[tone];
  return (
    <View testID={testID} style={[styles.pill, { backgroundColor: c[colours.fill] }, style]}>
      {icon ? <KitOrIonicon name={icon} size={ICON_DP} color={colours.label} /> : null}
      <Text variant="caption" color={colours.label} numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    minHeight: HEIGHT_DP,
    borderRadius: HEIGHT_DP / 2,
    paddingHorizontal: 9,
    borderWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
  },
  label: { fontFamily: fontFamily.semibold, lineHeight: 16 },
});
