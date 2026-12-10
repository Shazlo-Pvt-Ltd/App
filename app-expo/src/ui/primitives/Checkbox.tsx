import { Pressable, StyleSheet, View } from 'react-native';

import { colors, MIN_TOUCH_TARGET_DP, radii, spacing } from '../tokens';
import { Text } from './Text';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** What a screen reader says for the box, for example "I agree to the Terms and Privacy Policy". */
  accessibilityLabel: string;
  disabled?: boolean;
}

/** Just the box. The text beside it stays separate, so it can hold links of its own. */
export function Checkbox({ checked, onChange, accessibilityLabel, disabled = false }: CheckboxProps) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      // The visible box is 24dp; the touch target is the full minimum size.
      style={styles.target}
    >
      <View style={[styles.box, checked && styles.boxChecked]}>
        {checked ? (
          <Text variant="label" color="textOnBrand">
            ✓
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { width: MIN_TOUCH_TARGET_DP, height: MIN_TOUCH_TARGET_DP, alignItems: 'center', justifyContent: 'center' },
  box: {
    width: spacing.xl,
    height: spacing.xl,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.textSecondary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxChecked: { backgroundColor: colors.brand, borderColor: colors.brand },
});
