import { Pressable, View } from 'react-native';

import { makeStyles } from '../theme';
import { MIN_TOUCH_TARGET_DP, radii } from '../tokens';
import { Icon } from './Icon';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  /** What a screen reader says for the box, for example "I agree to the Terms and Privacy Policy". */
  accessibilityLabel: string;
  disabled?: boolean;
}

const BOX_DP = 22;
const TICK_DP = 15;

/**
 * The kit's box on its own: a 22 square with 4 corners. Off: white with a 1.5 grey border. On: navy
 * with a white tick. It draws only, with no touch target and nothing for a screen reader: a row that
 * holds it (S-37's piece rows) is the pressable checkbox, so the 48 target covers the whole row and
 * never the photo beside the box.
 */
export function CheckboxMark({ checked }: { checked: boolean }) {
  const styles = useStyles();
  return (
    <View style={[styles.box, checked && styles.boxChecked]} importantForAccessibility="no">
      {checked ? <Icon name="check" size={TICK_DP} color="textOnBrand" /> : null}
    </View>
  );
}

/**
 * The kit's checkbox: the box in a 48 touch target. Just the box: the text beside it stays
 * separate, so it can hold links of its own.
 */
export function Checkbox({ checked, onChange, accessibilityLabel, disabled = false }: CheckboxProps) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={() => onChange(!checked)}
      // The visible box is 22; the touch target is the full minimum size.
      style={styles.target}
    >
      <CheckboxMark checked={checked} />
    </Pressable>
  );
}

// Dark (S-37): off #1A1512 with a #4A3F37 border; on amber with an ink tick.
const useStyles = makeStyles((c) => ({
  target: { width: MIN_TOUCH_TARGET_DP, height: MIN_TOUCH_TARGET_DP, alignItems: 'center', justifyContent: 'center' },
  box: {
    width: BOX_DP,
    height: BOX_DP,
    borderRadius: radii.sm,
    borderWidth: 1.5,
    borderColor: c.borderControl,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxChecked: { backgroundColor: c.brand, borderColor: c.brand },
}));
