import { Pressable, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../primitives/Button';
import { KitOrIonicon, type IconName, type IoniconName } from '../primitives/Icon';
import { Text } from '../primitives/Text';
import { makeStyles } from '../theme';
import { MIN_TOUCH_TARGET_DP, spacing } from '../tokens';

export interface JoinGateProps {
  /** A kit icon or any Ionicons glyph, drawn 30 in a 72 grey circle. */
  icon: IconName | IoniconName;
  title: string;
  body: string;
  joinLabel: string;
  signInLabel: string;
  onJoin: () => void;
  onSignIn: () => void;
}

/**
 * Shown to a guest in place of a screen that needs an account: why it needs one, a way to join, and
 * a way in for someone who already has an account. The new design has no gate screen, so it is drawn
 * in the design's language and in step with the Join Shazlo sheet (S-09): a white screen, the icon in
 * a grey circle, the title, the reason, one navy button and an underlined link.
 */
export function JoinGate({ icon, title, body, joinLabel, signInLabel, onJoin, onSignIn }: JoinGateProps) {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.center}>
        <View style={styles.circle}>
          <KitOrIonicon name={icon} size={ICON_DP} color="textPrimary" />
        </View>
        <Text variant="gateTitle" accessibilityRole="header" style={[styles.centered, styles.title]}>
          {title}
        </Text>
        <Text variant="body" color="textSecondary" style={[styles.centered, styles.body]}>
          {body}
        </Text>
        <Button label={joinLabel} onPress={onJoin} style={styles.join} />
        <Pressable
          accessibilityRole="link"
          onPress={onSignIn}
          style={({ pressed }) => [styles.link, pressed && styles.pressed]}
        >
          <Text variant="body" style={styles.underlined}>
            {signInLabel}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const ICON_DP = 30;
const CIRCLE_DP = 72;

// The sheet's spacing: buttons 16 from the sides and the reason 40, the title 16 below the circle
// and the reason 8 below the title, the button 24 below it and the link right under the button.
// Dark: the screen #0E0B09 and the icon circle #241D19.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  center: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing.lg },
  circle: {
    alignSelf: 'center',
    width: CIRCLE_DP,
    height: CIRCLE_DP,
    borderRadius: CIRCLE_DP / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
  },
  centered: { textAlign: 'center' },
  title: { marginTop: spacing.lg, paddingHorizontal: spacing.sm },
  body: { marginTop: spacing.sm, paddingHorizontal: spacing.xl },
  join: { marginTop: spacing.xl },
  link: {
    alignSelf: 'center',
    minHeight: MIN_TOUCH_TARGET_DP,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.lg,
    justifyContent: 'center',
  },
  underlined: { textDecorationLine: 'underline' },
  pressed: { opacity: 0.6 },
}));
