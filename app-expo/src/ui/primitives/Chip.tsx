import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useColors } from '../theme';
import { radii, type ColorToken, type TypographyVariant } from '../tokens';
import { Icon } from './Icon';
import { Text } from './Text';

/**
 * The kit's three chips:
 * - `default`: white with a grey border, 15/400 ink ("Dresses").
 * - `selected`: tint with a navy border and a tick, 15/600 navy ("Kurtas").
 * - `solid`: navy with a 15/600 white label ("Swiping").
 */
export type ChipKind = 'default' | 'selected' | 'solid';

export interface ChipProps {
  label: string;
  kind?: ChipKind;
  /** Without it the chip is a plain label, not a control. */
  onPress?: () => void;
  /** `radio` for one choice among several (Home / Work / Other); `button` otherwise. */
  role?: 'button' | 'radio';
  /** Between the tick and the label. */
  gap?: number;
  disabled?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

interface Look {
  fill: ColorToken;
  border: number;
  borderColor?: ColorToken;
  label: ColorToken;
  text: TypographyVariant;
}

const LOOKS: Record<ChipKind, Look> = {
  default: { fill: 'card', border: 1, borderColor: 'chipBorder', label: 'textPrimary', text: 'body' },
  selected: { fill: 'brandSoft', border: 1.5, borderColor: 'brand', label: 'textBrand', text: 'strong' },
  solid: { fill: 'brand', border: 0, label: 'textOnBrand', text: 'strong' },
};

const HEIGHT_DP = 40;
const INSET_DP = 14;
const TICK_DP = 14;
/** The 40 chip keeps the 48 touch target. */
const CHIP_SLOP = { top: 4, bottom: 4 };

/** The kit's chip: 40 high with 20 corners, its content 14 in from each side. */
export function Chip({
  label,
  kind = 'default',
  onPress,
  role = 'button',
  gap = 6,
  disabled = false,
  accessibilityLabel,
  style,
}: ChipProps) {
  const c = useColors();
  const look = LOOKS[kind];
  const selected = kind !== 'default';
  // A design stroke sits inside the box without moving the content, so the padding gives the border back.
  const box: ViewStyle = {
    gap,
    paddingHorizontal: INSET_DP - look.border,
    backgroundColor: c[look.fill],
    borderWidth: look.border,
    borderColor: look.borderColor ? c[look.borderColor] : undefined,
  };
  const content = (
    <>
      {kind === 'selected' ? <Icon name="check" size={TICK_DP} color={look.label} /> : null}
      <Text variant={look.text} color={look.label} numberOfLines={1}>
        {label}
      </Text>
    </>
  );

  if (!onPress) {
    return <View style={[styles.chip, box, style]}>{content}</View>;
  }
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={role === 'radio' ? { checked: selected, disabled } : { selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={CHIP_SLOP}
      style={[styles.chip, box, style]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: HEIGHT_DP,
    borderRadius: radii.chip,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
});
