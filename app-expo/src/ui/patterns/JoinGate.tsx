import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../primitives/Button';
import { Gradient } from '../primitives/Gradient';
import { Text } from '../primitives/Text';
import { colors, fontFamily } from '../tokens';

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
/** The screen's height in the design, to place its background stops (0, 160, 330 and 440 px). */
const DESIGN_HEIGHT = 844;

/**
 * Shown to a guest in place of a screen that needs an account. It is the design screen "Closets,
 * guest" (GuestClosets in the canvas): why it needs one, JOIN NOW, and a way in for someone who
 * already has an account.
 */
export function JoinGate({ icon, title, body, joinLabel, signInLabel, onJoin, onSignIn }: JoinGateProps) {
  return (
    <Gradient
      colors={['#8E949C', '#C9CDD2', '#EEF0F2', colors.background]}
      locations={[0, 160 / DESIGN_HEIGHT, 330 / DESIGN_HEIGHT, 440 / DESIGN_HEIGHT]}
      style={styles.root}
    >
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <View style={styles.center}>
          <Ionicons name={icon} size={ICON_SIZE_DP} color={colors.brand} accessibilityElementsHidden />
          <Text variant="gateTitle" accessibilityRole="header" style={styles.centered}>
            {title}
          </Text>
          <Text variant="bodyLarge" color="textSecondary" style={[styles.centered, styles.body]}>
            {body}
          </Text>
          <View style={styles.join}>
            <Button label={joinLabel} variant="accent" onPress={onJoin} />
          </View>
          <Pressable accessibilityRole="link" onPress={onSignIn} style={styles.link}>
            <Text variant="body" color="textSecondary" style={styles.linkLabel}>
              {signInLabel}
            </Text>
          </Pressable>
        </View>
      </SafeAreaView>
    </Gradient>
  );
}

// Spacing as in the screen: 32 at the sides, 12 between items, 8 more above JOIN NOW.
const styles = StyleSheet.create({
  root: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  body: { lineHeight: 22.5 },
  join: { marginTop: 8 },
  link: { minHeight: 44, justifyContent: 'center' },
  linkLabel: { fontFamily: fontFamily.medium },
});
