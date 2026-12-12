import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button } from '../primitives/Button';
import { Screen } from '../primitives/Screen';
import { Text } from '../primitives/Text';
import { colors, MIN_TOUCH_TARGET_DP, spacing } from '../tokens';

export interface JoinGateProps {
  icon: ComponentProps<typeof Ionicons>['name'];
  title: string;
  body: string;
  joinLabel: string;
  signInLabel: string;
  onJoin: () => void;
  onSignIn: () => void;
}

const ICON_SIZE_DP = 48;

/**
 * Shown to a guest in place of a screen that needs an account (the designs' guest Closets screen):
 * why it needs one, JOIN NOW, and a way in for someone who already has an account.
 */
export function JoinGate({ icon, title, body, joinLabel, signInLabel, onJoin, onSignIn }: JoinGateProps) {
  return (
    <Screen>
      <View style={styles.center}>
        <Ionicons name={icon} size={ICON_SIZE_DP} color={colors.brand} accessibilityElementsHidden />
        <Text variant="title" accessibilityRole="header" style={styles.centered}>
          {title}
        </Text>
        <Text variant="body" color="textSecondary" style={styles.centered}>
          {body}
        </Text>
        <View style={styles.join}>
          <Button label={joinLabel} variant="accent" onPress={onJoin} />
        </View>
        <Pressable accessibilityRole="link" onPress={onSignIn} style={styles.link}>
          <Text variant="label" color="textSecondary">
            {signInLabel}
          </Text>
        </Pressable>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, paddingHorizontal: spacing.lg },
  centered: { textAlign: 'center' },
  join: { alignSelf: 'stretch', marginTop: spacing.sm },
  link: { minHeight: MIN_TOUCH_TARGET_DP, justifyContent: 'center' },
});
