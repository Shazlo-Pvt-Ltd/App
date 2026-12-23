import { Image } from 'expo-image';
import { useContext } from 'react';
import { Modal, Pressable, View } from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Icon, makeStyles, MIN_TOUCH_TARGET_DP } from '../../../ui';

export interface ReviewPhotoViewerProps {
  /** The photo to show; null keeps the viewer closed. */
  url: string | null;
  /** The close button or Android's Back. */
  onClose: () => void;
}

const CLOSE_ICON_DP = 24;
/** The close button's gap from the top and right edges, inside the safe area. */
const CLOSE_INSET_DP = 8;

/**
 * A customer photo from a review, shown bigger: the whole photo on black, over everything, with a
 * close button at the top right. The design has no viewer, so it keeps to the plainest one.
 *
 * The modal draws under the status and navigation bars, so the black covers the whole screen.
 * Without a SafeAreaProvider (in tests) the close button sits at the plain inset.
 */
export function ReviewPhotoViewer({ url, onClose }: ReviewPhotoViewerProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const insets = useContext(SafeAreaInsetsContext);
  return (
    <Modal
      visible={url !== null}
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.root} accessibilityViewIsModal testID="review-photo-viewer">
        {url ? (
          <Image
            source={{ uri: url }}
            contentFit="contain"
            cachePolicy="memory-disk"
            style={styles.photo}
            accessible
            accessibilityRole="image"
            accessibilityLabel={t('products.customerPhoto')}
            testID="review-photo-viewer-image"
          />
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('products.closePhoto')}
          onPress={onClose}
          style={[
            styles.close,
            { top: (insets?.top ?? 0) + CLOSE_INSET_DP, right: (insets?.right ?? 0) + CLOSE_INSET_DP },
          ]}
        >
          <Icon name="x" size={CLOSE_ICON_DP} color="textOnPhoto" />
        </Pressable>
      </View>
    </Modal>
  );
}

// Black with a white close in both themes (backgroundInverse and textOnPhoto do not change in dark):
// a photo viewer stays black. Read through the theme all the same, like every other colour.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.backgroundInverse },
  photo: { flex: 1 },
  close: {
    position: 'absolute',
    width: MIN_TOUCH_TARGET_DP,
    height: MIN_TOUCH_TARGET_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
