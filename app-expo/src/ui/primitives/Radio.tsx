import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { makeStyles } from '../theme';
import { MIN_TOUCH_TARGET_DP } from '../tokens';
import { Text } from './Text';

/** A radio needs a name: its visible label, or an accessibility label when it has none. */
type Named = { label: string; accessibilityLabel?: string } | { label?: undefined; accessibilityLabel: string };

export type RadioProps = Named & {
  checked: boolean;
  onPress: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

export interface RadioRowProps {
  /** 15/400, 10 to the right of the radio. */
  label: string;
  checked: boolean;
  onPress: () => void;
  /** What a screen reader says, when it should differ from the label. */
  accessibilityLabel?: string;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
}

const BOX_DP = 20;
const RING_DP = 17;
const DOT_DP = 9;
const LABEL_GAP_DP = 10;
/** Rows of choices sit 52 apart (S-31's ways to pay). */
const ROW_PITCH_DP = 52;

function Circle({ checked }: { checked: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.box}>
      <View style={[styles.ring, checked ? styles.ringOn : styles.ringOff]}>
        {checked ? <View style={styles.dot} /> : null}
      </View>
    </View>
  );
}

function RadioBase({
  label,
  accessibilityLabel,
  checked,
  onPress,
  disabled = false,
  style,
  rowHeight,
}: (RadioProps | RadioRowProps) & { rowHeight: number }) {
  const styles = useStyles();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ checked, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[label === undefined ? styles.target : [styles.row, { minHeight: rowHeight }], style]}
    >
      <Circle checked={checked} />
      {label === undefined ? null : <Text style={styles.label}>{label}</Text>}
    </Pressable>
  );
}

/**
 * The kit's radio: a 17 ring in a 20 box. On: a 2px ink ring around a 9 ink dot. Off: a 1.5px grey
 * ring. Without a label it is the radio alone in a 48 touch target; with one, the radio and its label
 * form one row at least 48 high, all of it pressable.
 */
export function Radio(props: RadioProps) {
  return <RadioBase {...props} rowHeight={MIN_TOUCH_TARGET_DP} />;
}

/** A full-width choice in a list: the radio and its label in a 52-high row. */
export function RadioRow(props: RadioRowProps) {
  return <RadioBase {...props} rowHeight={ROW_PITCH_DP} />;
}

// Dark (S-37): on, the ring and dot are paper (#FFFCE3); off, the ring is #4A3F37.
const useStyles = makeStyles((c) => ({
  target: { width: MIN_TOUCH_TARGET_DP, height: MIN_TOUCH_TARGET_DP, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: LABEL_GAP_DP },
  box: { width: BOX_DP, height: BOX_DP, alignItems: 'center', justifyContent: 'center' },
  ring: {
    width: RING_DP,
    height: RING_DP,
    borderRadius: RING_DP / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringOn: { borderWidth: 2, borderColor: c.textPrimary },
  ringOff: { borderWidth: 1.5, borderColor: c.borderControl },
  dot: { width: DOT_DP, height: DOT_DP, borderRadius: DOT_DP / 2, backgroundColor: c.textPrimary },
  label: { flexShrink: 1 },
}));
