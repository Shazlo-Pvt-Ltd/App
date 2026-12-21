import { Image, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, Gradient, makeStyles, useWashes } from '../../../ui';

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

/** The logo with its tagline, 262x103 (the image's own 308x121 scaled), centred across the screen. */
const LOGO = require('../../../../assets/design/logo-tagline.png') as number;
const LOGO_WIDTH_DP = 262;
const LOGO_HEIGHT_DP = 103;
/** The logo's centre sits at y 356.5 of the 844-high design, so at the same share of a taller or shorter screen. */
const LOGO_CENTRE_TOP = `${(356.5 / 844) * 100}%` as const;

// The collage's geometry, exactly as in the screen: a 690-wide, three-column grid with 16 gaps,
// 230-high tiles with 18 corners, offset (-150, -120), turned -22 degrees, at 40% opacity.
const COLLAGE_WIDTH = 690;
const COLLAGE_GAP = 16;
const TILE_WIDTH = (COLLAGE_WIDTH - 2 * COLLAGE_GAP) / 3;
const TILE_HEIGHT = 230;

/** The design screen "Welcome" (Main in the canvas). */
export function WelcomeScreen({ onStart, onSignIn }: WelcomeScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  // Welcome is the same in both themes (dark.md verifier corrections): the welcome wash, the black
  // root and the gold and outlined buttons read tokens that keep their values in dark.
  const { welcome } = useWashes();
  return (
    <View style={styles.root} testID="welcome-screen">
      <View style={styles.collage} importantForAccessibility="no-hide-descendants">
        {PHOTOS.map((photo, index) => (
          <Image key={index} source={photo} style={styles.tile} resizeMode="cover" />
        ))}
      </View>
      <Gradient colors={welcome.colors} locations={welcome.locations} style={StyleSheet.absoluteFill} />
      <Image
        source={LOGO}
        accessible
        accessibilityRole="header"
        accessibilityLabel={t('welcome.logo')}
        style={styles.logo}
        resizeMode="contain"
      />
      <SafeAreaView edges={['bottom']}>
        <View style={styles.actions}>
          <Button label={t('welcome.start')} variant="gold" onPress={onStart} />
          <Button label={t('welcome.haveAccount')} variant="outlineLight" onPress={onSignIn} />
        </View>
      </SafeAreaView>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: c.backgroundInverse, overflow: 'hidden' },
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
  // Placed on the whole screen, like the wall, not in the space left above the buttons.
  logo: {
    position: 'absolute',
    top: LOGO_CENTRE_TOP,
    left: '50%',
    width: LOGO_WIDTH_DP,
    height: LOGO_HEIGHT_DP,
    marginTop: -LOGO_HEIGHT_DP / 2,
    marginLeft: -LOGO_WIDTH_DP / 2,
  },
  // 24 at the sides, 14 between the two 54 buttons, and 24 under the last one, above the system bar.
  actions: { gap: 14, paddingHorizontal: 24, paddingBottom: 24 },
}));
