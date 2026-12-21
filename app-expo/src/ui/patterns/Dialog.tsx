import { useContext, type ReactNode } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, useWindowDimensions, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { makeStyles } from '../theme';
import { radii } from '../tokens';

export interface DialogProps {
  /** A tap on the scrim, while the dialog may be dismissed. */
  onDismiss: () => void;
  /** False while something is in flight: the scrim then does nothing. Defaults to true. */
  dismissable?: boolean;
  /** The dialog's name for screen readers, such as "Delete your account?". */
  accessibilityLabel: string;
  /** The card's content. The card pads it 26 at the top and 20 at the sides and bottom. */
  children: ReactNode;
  /** Names the card; its scrim is `${testID}-scrim` and the view its content scrolls in `${testID}-scroll`. */
  testID?: string;
}

/** The design's card is 342 wide on a 390 screen: 24 from each side. */
const CARD_MAX_DP = 342;
const CARD_MARGIN_DP = 24;

/**
 * The design's centred dialog (S-43): a 45% black scrim over the screen behind it, and a white card
 * with 16 corners in the middle. It is not a Modal: it is the whole content of a route presented as
 * a transparent modal, so the screen behind stays drawn and the route owns Back. A route that must
 * not close while busy also stops Back itself.
 *
 * The route draws under the status and navigation bars (Android is edge-to-edge), so the card is
 * centred inside the safe area, and the keyboard pushes it up, keeping a password field in view.
 * Without a SafeAreaProvider (in tests) the safe area is 0. A card taller than the room left (a small
 * phone with the keyboard open, a large font) shrinks to that room and its content scrolls; a tap
 * on a button still lands while the keyboard is open.
 */
export function Dialog({ onDismiss, dismissable = true, accessibilityLabel, children, testID }: DialogProps) {
  const styles = useStyles();
  const insets = useContext(SafeAreaInsetsContext);
  const { width } = useWindowDimensions();
  const cardWidth = Math.min(CARD_MAX_DP, width - 2 * CARD_MARGIN_DP);

  function dismiss(): void {
    if (dismissable) onDismiss();
  }

  return (
    <View style={styles.root}>
      <Pressable
        style={styles.scrim}
        onPress={dismiss}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        testID={testID ? `${testID}-scrim` : undefined}
      />
      <View style={[styles.safeArea, { paddingTop: insets?.top ?? 0, paddingBottom: insets?.bottom ?? 0 }]}>
        {/* Its own padding is the keyboard's height, so the safe area sits on the view around it. */}
        <KeyboardAvoidingView behavior="padding" style={styles.centre}>
          <View
            style={[styles.card, { width: cardWidth }]}
            accessibilityViewIsModal
            accessibilityLabel={accessibilityLabel}
            testID={testID}
          >
            <ScrollView
              style={styles.scroll}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              bounces={false}
              testID={testID ? `${testID}-scroll` : undefined}
            >
              {children}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </View>
  );
}

// Dark (S-43): a 60% black scrim and the card #1A1512.
const useStyles = makeStyles((c) => ({
  root: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.scrim },
  // Taps around the card fall through to the scrim.
  safeArea: { flex: 1, pointerEvents: 'box-none' },
  centre: { flex: 1, alignItems: 'center', justifyContent: 'center', pointerEvents: 'box-none' },
  // Never taller than the room between the safe area and the keyboard: past that it shrinks.
  card: { flexShrink: 1, backgroundColor: c.card, borderRadius: radii.card },
  // As tall as the content, up to the card's room; the padding scrolls with the content.
  scroll: { flexGrow: 0 },
  content: { paddingTop: 26, paddingHorizontal: 20, paddingBottom: 20 },
}));
