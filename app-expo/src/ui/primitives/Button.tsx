import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from 'react-native';

import { colors, radii, type ColorToken, type TypographyVariant } from '../tokens';
import { DIAGONAL, Gradient } from './Gradient';
import { Text } from './Text';

/**
 * The button styles of the design screens:
 * - `primary`: navy, white label (Sign in, Create account, I have verified my email)
 * - `secondary`: white with a grey border (Continue with Google, Sign out, Send the email again)
 * - `accent`: the gold gradient with a navy capitalised label (JOIN NOW)
 * - `gold`: the welcome screen's solid gold (Start swiping)
 * - `outlineLight`: outlined in white, for dark screens (the welcome screen's I have an account)
 */
export type ButtonVariant = 'primary' | 'secondary' | 'accent' | 'gold' | 'outlineLight';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  /**
   * `compact`: 48dp with the smaller label (Sign in's Continue with Google). `large`: 54dp, 14dp
   * corners and a 16dp label (How it works' Start swiping).
   */
  size?: 'regular' | 'compact' | 'large';
  /** An icon before the label (Sign out). */
  icon?: ComponentProps<typeof Ionicons>['name'];
  disabled?: boolean;
  /** Shows a spinner and blocks repeat taps while an action is in flight. */
  busy?: boolean;
  accessibilityHint?: string;
}

const LOOK: Record<
  ButtonVariant,
  { container: ViewStyle; text: TypographyVariant; color: ColorToken | 'onDark'; height: number; radius: number }
> = {
  primary: {
    container: { backgroundColor: colors.brand, borderWidth: 1, borderColor: colors.brand },
    text: 'button',
    color: 'textOnBrand',
    height: 52,
    radius: radii.md,
  },
  secondary: {
    container: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.borderButton },
    text: 'button',
    color: 'textPrimary',
    height: 52,
    radius: radii.md,
  },
  accent: { container: {}, text: 'cta', color: 'brand', height: 50, radius: radii.lg },
  gold: {
    container: { backgroundColor: colors.goldSolid },
    text: 'buttonLarge',
    color: 'textPrimary',
    height: 56,
    radius: radii.lg,
  },
  outlineLight: {
    container: { borderWidth: 1, borderColor: 'rgba(255, 255, 255, 0.6)' },
    text: 'buttonLarge',
    color: 'onDark',
    height: 56,
    radius: radii.lg,
  },
};

const COMPACT_HEIGHT = 48;
const LARGE_HEIGHT = 54;
const ICON_DP = 18;

export function Button({
  label,
  onPress,
  variant = 'primary',
  size = 'regular',
  icon,
  disabled = false,
  busy = false,
  accessibilityHint,
}: ButtonProps) {
  const inactive = disabled || busy;
  const look = LOOK[variant];
  const compact = size === 'compact';
  const large = size === 'large';
  const textColor = look.color === 'onDark' ? colors.textOnBrand : colors[look.color];
  const shape: ViewStyle = {
    minHeight: compact ? COMPACT_HEIGHT : large ? LARGE_HEIGHT : look.height,
    borderRadius: large ? radii.lg : look.radius,
  };

  const content = busy ? (
    <ActivityIndicator color={textColor} />
  ) : (
    <View style={styles.row}>
      {icon ? <Ionicons name={icon} size={ICON_DP} color={textColor} accessibilityElementsHidden /> : null}
      <Text
        variant={compact ? 'buttonSmall' : large ? 'buttonMedium' : look.text}
        color={look.color === 'onDark' ? 'textOnBrand' : look.color}
      >
        {label}
      </Text>
    </View>
  );

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [variant === 'accent' ? styles.shadow : null, (pressed || inactive) && styles.dimmed]}
    >
      {variant === 'accent' ? (
        <Gradient colors={[colors.goldStart, colors.goldEnd]} {...DIAGONAL} style={[styles.base, shape]}>
          {content}
        </Gradient>
      ) : (
        <View style={[styles.base, shape, look.container]}>{content}</View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 30, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  dimmed: { opacity: 0.6 },
  // The gold button's glow: 0 4px 14px rgba(239, 174, 52, 0.35).
  shadow: {
    borderRadius: radii.lg,
    shadowColor: '#EFAE34',
    shadowOpacity: 0.35,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
});
