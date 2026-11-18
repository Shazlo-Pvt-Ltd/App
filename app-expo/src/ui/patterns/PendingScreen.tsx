import { StyleSheet, View } from 'react-native';

import { Screen } from '../primitives/Screen';
import { Text } from '../primitives/Text';
import { spacing } from '../tokens';

export interface PendingScreenProps {
  title: string;
  /** Plain-language note of which phase builds this screen. */
  note: string;
}

/**
 * Marks a route whose screen is not built yet, so navigation, deep links and typed routes
 * work from P0. Each one is replaced by the real screen in its phase (architecture section 17).
 */
export function PendingScreen({ title, note }: PendingScreenProps) {
  return (
    <Screen>
      <View style={styles.center}>
        <Text variant="title" accessibilityRole="header">
          {title}
        </Text>
        <Text variant="body" color="textSecondary" style={styles.note}>
          {note}
        </Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  note: { marginTop: spacing.sm, textAlign: 'center' },
});
