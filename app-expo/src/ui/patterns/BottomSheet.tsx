import { useContext, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { makeStyles } from '../theme';
import { radii } from '../tokens';

export interface BottomSheetProps {
  visible: boolean;
  /** A tap on the scrim or Android's Back, while the sheet may be dismissed. */
  onClose: () => void;
  /** What sits below the grabber. Each sheet lays out its own content, insets and bottom padding. */
  children: ReactNode;
  /** False while something is in flight: the scrim and Back then do nothing. */
  dismissable?: boolean;
  /** The sheet's name for screen readers, such as "Share this item". */
  accessibilityLabel?: string;
  /** Names the sheet; its scrim is `${testID}-scrim`. */
  testID?: string;
}

/**
 * The bottom sheet of the design (S-15, S-17, S-23 and the Share sheet): a 45% black scrim over
 * the screen, and a sheet with 24 top corners and a 40 by 5 grabber 10 from its top.
 *
 * The modal draws under the status and navigation bars (Android is edge-to-edge), so the scrim
 * covers the whole screen and the sheet runs to the bottom edge, padded by the bottom safe area.
 * Without a SafeAreaProvider (in tests) that padding is 0.
 */
export function BottomSheet({
  visible,
  onClose,
  children,
  dismissable = true,
  accessibilityLabel,
  testID,
}: BottomSheetProps) {
  const styles = useStyles();
  const insets = useContext(SafeAreaInsetsContext);

  function close(): void {
    if (dismissable) onClose();
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={close}
    >
      {/* Keeps a sheet with a text field above the keyboard: the modal window is not resized for it. */}
      <KeyboardAvoidingView style={styles.root} behavior="padding">
        <Pressable
          style={styles.scrim}
          onPress={close}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID={testID ? `${testID}-scrim` : undefined}
        />
        <View
          style={[styles.sheet, { paddingBottom: insets?.bottom ?? 0 }]}
          accessibilityViewIsModal
          accessibilityLabel={accessibilityLabel}
          testID={testID}
        >
          <View style={styles.grabber} />
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// The design's sheet: white, top corners 24, the grabber 40 by 5 with radius 3, 10 below the top.
// It never grows past 90% of the screen, so some scrim always shows; a long list inside scrolls.
// Dark: a 60% black scrim, the sheet #1A1512 and the grabber #4A3F37.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.scrim },
  sheet: {
    maxHeight: '90%',
    backgroundColor: c.card,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingTop: 10,
  },
  grabber: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: c.sheetHandle },
}));
