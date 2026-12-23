import { View, type StyleProp, type ViewStyle } from 'react-native';

import { makeStyles } from '../theme';
import { Text } from './Text';

export interface DividerProps {
  /** A 13/400 grey label between two lines: "or with email", "or". */
  label?: string;
  /**
   * The design's text box, wider than the words, with the text centred in it: 90 for "or with email"
   * (S-06), 30 for "or" (S-07). Without it the box is as wide as the words.
   */
  labelWidth?: number;
  style?: StyleProp<ViewStyle>;
}

/** A 1px line in the line colour; with a label, two lines that stop 4 short of the label's box. */
export function Divider({ label, labelWidth, style }: DividerProps) {
  const styles = useStyles();
  if (label === undefined) {
    return (
      <View
        style={[styles.line, styles.alone, style]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      />
    );
  }
  return (
    <View style={[styles.row, style]}>
      <View style={[styles.line, styles.side]} />
      <Text
        variant="caption"
        color="textTertiary"
        style={[styles.label, labelWidth === undefined ? null : { width: labelWidth }]}
      >
        {label}
      </Text>
      <View style={[styles.line, styles.side]} />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  line: { height: 1, backgroundColor: c.border },
  alone: { alignSelf: 'stretch' },
  side: { flex: 1 },
  label: { textAlign: 'center' },
}));
