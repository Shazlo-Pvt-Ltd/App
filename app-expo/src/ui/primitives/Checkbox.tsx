import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { colors, MIN_TOUCH_TARGET_DP, radii } from '../tokens';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** What a screen reader says for the box, for example "I agree to the Terms and Privacy Policy". */
  accessibilityLabel: string;
  disabled?: boolean;
}

const BOX_DP = 22;
const TICK_DP = 16;

/**
 * The design screens' checkbox: a 22dp square with 4dp corners, navy with a white tick when checked.
 * Just the box: the text beside it stays separate, so it can hold links of its own.
 */
export function Checkbox({ checked, onChange, accessibilityLabel, disabled = false }: CheckboxProps) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      // The visible box is 22dp; the touch target is the full minimum size.
      style={styles.target}
    >
      <View style={[styles.box, checked && styles.boxChecked]}>
        {checked ? <Ionicons name="checkmark" size={TICK_DP} color={colors.textOnBrand} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  target: { width: MIN_TOUCH_TARGET_DP, height: MIN_TOUCH_TARGET_DP, alignItems: 'center', justifyContent: 'center' },
  box: {
    width: BOX_DP,
    height: BOX_DP,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxChecked: { backgroundColor: colors.brand, borderColor: colors.brand },
});
