import { Image, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, Gradient } from '../../../ui';

export interface WelcomeScreenProps {
  onStart: () => void;
  onSignIn: () => void;
}

/** The product photos of the design's background collage, in its order (two repeat to fill the grid). */
const PHOTOS = [
  require('../../../../assets/design/welcome/01.jpg'),
  require('../../../../assets/design/welcome/02.jpg'),
  require('../../../../assets/design/welcome/03.jpg'),
  require('../../../../assets/design/welcome/04.jpg'),
  require('../../../../assets/design/welcome/05.jpg'),
  require('../../../../assets/design/welcome/06.jpg'),
  require('../../../../assets/design/welcome/07.jpg'),
  require('../../../../assets/design/welcome/08.jpg'),
  require('../../../../assets/design/welcome/09.jpg'),
  require('../../../../assets/design/welcome/01.jpg'),
  require('../../../../assets/design/welcome/10.jpg'),
  require('../../../../assets/design/welcome/02.jpg'),
] as number[];

const LOGO = require('../../../../assets/design/logo-tagline.png') as number;
const LOGO_WIDTH_DP = 260;
const LOGO_ASPECT = 308 / 121; // the image's own width and height

// The collage's geometry, exactly as in the screen: a 690-wide, three-column grid with 16 gaps,
// 230-high tiles with 18 corners, offset (-150, -120), turned -22 degrees, at 40% opacity.
const COLLAGE_WIDTH = 690;
const COLLAGE_GAP = 16;
const TILE_WIDTH = (COLLAGE_WIDTH - 2 * COLLAGE_GAP) / 3;
const TILE_HEIGHT = 230;

/** The design screen "Welcome" (Main in the canvas). */
export function WelcomeScreen({ onStart, onSignIn }: WelcomeScreenProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.root}>
      <View style={styles.collage} importantForAccessibility="no-hide-descendants">
        {PHOTOS.map((photo, index) => (
          <Image key={index} source={photo} style={styles.tile} resizeMode="cover" />
        ))}
      </View>
      <Gradient
        colors={['rgba(0, 0, 0, 0.35)', 'rgba(0, 0, 0, 0.55)', 'rgba(0, 0, 0, 0.92)']}
        locations={[0, 0.55, 1]}
        style={StyleSheet.absoluteFill}
      />
      <SafeAreaView style={styles.content} edges={['top', 'bottom']}>
        <View style={styles.brand}>
          <Image
            source={LOGO}
            accessible
            accessibilityRole="header"
            accessibilityLabel={t('welcome.logo')}
            style={styles.logo}
            resizeMode="contain"
          />
        </View>
        <View style={styles.actions}>
          <Button label={t('welcome.start')} variant="gold" onPress={onStart} />
          <Button label={t('welcome.haveAccount')} variant="outlineLight" onPress={onSignIn} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.backgroundInverse, overflow: 'hidden' },
  collage: {
    position: 'absolute',
    left: -150,
    top: -120,
    width: COLLAGE_WIDTH,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: COLLAGE_GAP,
    opacity: 0.4,
    transform: [{ rotate: '-22deg' }],
  },
  tile: { width: TILE_WIDTH, height: TILE_HEIGHT, borderRadius: 18 },
  content: { flex: 1 },
  brand: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  logo: { width: LOGO_WIDTH_DP, height: LOGO_WIDTH_DP / LOGO_ASPECT },
  actions: { gap: 12, paddingHorizontal: 24, paddingBottom: 44 },
});
