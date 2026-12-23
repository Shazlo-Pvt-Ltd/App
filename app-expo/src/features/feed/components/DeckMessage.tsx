import { StyleSheet, View } from 'react-native';

import { Button, Text } from '../../../ui';

export interface DeckMessageProps {
  title: string;
  body: string;
  action?: { label: string; onPress: () => void };
}

/** A centred message where the deck would be: saving swipes, no network, or the feed failing. */
export function DeckMessage({ title, body, action }: DeckMessageProps) {
  return (
    <View style={styles.root}>
      <Text variant="cardTitle" accessibilityRole="header" style={styles.centered}>
        {title}
      </Text>
      <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
        {body}
      </Text>
      {action ? (
        <View style={styles.button}>
          <Button label={action.label} variant="secondary" onPress={action.onPress} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 36 },
  centered: { textAlign: 'center' },
  button: { alignSelf: 'stretch', marginTop: 8 },
});
