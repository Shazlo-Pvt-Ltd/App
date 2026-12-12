import { ActivityIndicator, Pressable, StyleSheet } from 'react-native';

import { colors, MIN_TOUCH_TARGET_DP, radii, spacing } from '../tokens';
import { Text } from './Text';

export interface ButtonProps {
  label: string;
  onPress: () => void;
  /** `accent` is the gold call to action, such as JOIN NOW. */
  variant?: 'primary' | 'secondary' | 'accent';
  disabled?: boolean;
  /** Shows a spinner and blocks repeat taps while an action is in flight. */
  busy?: boolean;
  accessibilityHint?: string;
}

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  busy = false,
  accessibilityHint,
}: ButtonProps) {
  const inactive = disabled || busy;
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [styles.base, styles[variant], (pressed || inactive) && styles.dimmed]}
    >
      {busy ? (
        <ActivityIndicator color={primary ? colors.textOnBrand : colors.brand} />
      ) : (
        <Text variant="label" color={primary ? 'textOnBrand' : 'brand'}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: MIN_TOUCH_TARGET_DP,
    paddingHorizontal: spacing.xl,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: { backgroundColor: colors.brand },
  accent: { backgroundColor: colors.accent },
  secondary: { backgroundColor: colors.background, borderWidth: 1, borderColor: colors.brand },
  dimmed: { opacity: 0.6 },
});
