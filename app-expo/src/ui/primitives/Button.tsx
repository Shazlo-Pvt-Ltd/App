import { ActivityIndicator, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useColors } from '../theme';
import { MIN_TOUCH_TARGET_DP, radii, type ColorToken, type TypographyVariant } from '../tokens';
import { KitOrIonicon, type IconName, type IoniconName } from './Icon';
import { Text } from './Text';

/**
 * The button styles of the design screens:
 * - `primary`: navy, white label (dark: amber, ink label). One per screen, for the main action.
 * - `secondary`: white with a grey border, for every other action (dark: the card colour).
 * - `danger`: filled rust, white label (Delete my account; dark: lighter rust, ink label).
 * - `blocked`: grey with a grey label, and never pressable (Pick a size for 1 item).
 * - `gold`: the welcome screen's solid gold (Start swiping). The same in both themes.
 * - `outlineLight`: outlined in white, for dark screens (the welcome screen's I have an account). The
 *   same in both themes: Welcome is kept.
 */
export type ButtonVariant = 'primary' | 'secondary' | 'danger' | 'blocked' | 'gold' | 'outlineLight';

/**
 * Heights, all with 12 corners and a 16/600 label unless noted:
 * - `regular` 54: every main call to action.
 * - `medium` 52: outlined actions such as Keep swiping, Sign out, Return items, Create closet.
 * - `small` 50: Sign up's Continue with Google, the checkout bar, Liked's Start swiping.
 * - `compact` 48, with a 15/600 label: Sign in's Continue with Google.
 * - `xsmall` 46: the paired buttons under a card (S-25, S-30), with a 48 touch target.
 * - `large` 54 with 14 corners: the swipe lesson, Help, You have seen it all.
 *
 * `gold` and `outlineLight` are always 54 high with 14 corners and a 17/600 label (S-01).
 */
export type ButtonSize = 'regular' | 'medium' | 'small' | 'compact' | 'xsmall' | 'large';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Overrides the size's label type, for example `buttonSmall` on a 50 button. */
  labelVariant?: TypographyVariant;
  /** A kit icon or any Ionicons glyph, 18 before the label. */
  icon?: IconName | IoniconName;
  /** Narrows the button to its label, with 21 each side instead of 30, centred in its parent. */
  hug?: boolean;
  disabled?: boolean;
  /** Shows a spinner and blocks repeat taps while an action is in flight. */
  busy?: boolean;
  /** What a screen reader says, when it should differ from the label. */
  accessibilityLabel?: string;
  accessibilityHint?: string;
  /** Layout from outside, such as a fixed width (174) or flex. */
  style?: StyleProp<ViewStyle>;
}

interface Shape {
  height: number;
  radius: number;
  label: TypographyVariant;
}

const SIZES: Record<ButtonSize, Shape> = {
  regular: { height: 54, radius: radii.md, label: 'button' },
  medium: { height: 52, radius: radii.md, label: 'button' },
  small: { height: 50, radius: radii.md, label: 'button' },
  compact: { height: 48, radius: radii.md, label: 'buttonSmall' },
  xsmall: { height: 46, radius: radii.md, label: 'button' },
  large: { height: 54, radius: radii.lg, label: 'buttonMedium' },
};

/** The welcome screen's two buttons, whatever size is asked for. */
const WELCOME: Shape = { height: 54, radius: radii.lg, label: 'buttonLarge' };

interface Look {
  fill?: ColorToken;
  border?: ColorToken;
  label: ColorToken;
  /** A label type that wins over the size's (the blocked button's 15/600). */
  labelVariant?: TypographyVariant;
  /** A fixed shape that ignores `size`. */
  shape?: Shape;
}

const LOOKS: Record<ButtonVariant, Look> = {
  primary: { fill: 'brand', border: 'brand', label: 'textOnBrand' },
  secondary: { fill: 'card', border: 'borderButton', label: 'textPrimary' },
  danger: { fill: 'dangerStrong', border: 'dangerStrong', label: 'textOnBrand' },
  // The blocked bar's own label token: #4A4A50 in light as before, #B5AA9C in dark (dark.md conflict 12).
  blocked: { fill: 'blockedFill', border: 'blockedFill', label: 'blockedText', labelVariant: 'buttonSmall' },
  // The design's label on gold is ink (#111111), not navy, and stays ink in dark.
  gold: { fill: 'goldSolid', label: 'inkFixed', shape: WELCOME },
  outlineLight: { border: 'outlineLightBorder', label: 'textOnPhoto', shape: WELCOME },
};

const ICON_DP = 18;
const PADDING_DP = 30;
const HUG_PADDING_DP = 21;

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'regular',
  labelVariant,
  icon,
  hug = false,
  disabled = false,
  busy = false,
  accessibilityLabel,
  accessibilityHint,
  style,
}: ButtonProps) {
  const c = useColors();
  const look = LOOKS[variant];
  const shape = look.shape ?? SIZES[size];
  const blocked = variant === 'blocked';
  const inactive = blocked || disabled || busy;
  // A button lower than the touch target keeps a 48 hit area.
  const slop = Math.max(0, (MIN_TOUCH_TARGET_DP - shape.height) / 2);

  const box: ViewStyle = {
    minHeight: shape.height,
    borderRadius: shape.radius,
    paddingHorizontal: hug ? HUG_PADDING_DP : PADDING_DP,
    backgroundColor: look.fill ? c[look.fill] : undefined,
    borderWidth: look.border ? 1 : 0,
    borderColor: look.border ? c[look.border] : undefined,
  };

  const content = busy ? (
    <ActivityIndicator color={c[look.label]} />
  ) : (
    <View style={styles.row}>
      {icon ? <KitOrIonicon name={icon} size={ICON_DP} color={look.label} /> : null}
      <Text variant={labelVariant ?? look.labelVariant ?? shape.label} color={look.label}>
        {label}
      </Text>
    </View>
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      hitSlop={slop > 0 ? { top: slop, bottom: slop } : undefined}
      style={({ pressed }) => [
        styles.base,
        box,
        hug && styles.hug,
        // The blocked button is a state, not a dimmed button.
        (pressed || disabled || busy) && !blocked && styles.dimmed,
        style,
      ]}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  hug: { alignSelf: 'center' },
  dimmed: { opacity: 0.6 },
});
