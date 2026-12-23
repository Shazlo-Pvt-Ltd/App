import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';

import { useTranslation } from '../../../lib/i18n';
import { makeStyles, radii } from '../../../ui';

const PULSE_MS = 700;
const SIZE_CHIPS = 5;

/**
 * The waiting card of the design screen "DiscoverOfflineEmpty": a photo block, five size chips,
 * the name lines and the price, pulsing while cards load.
 */
export function DeckSkeleton() {
  const { t } = useTranslation();
  const styles = useStyles();
  const opacity = useSharedValue(1);
  useEffect(() => {
    opacity.value = withRepeat(withTiming(0.55, { duration: PULSE_MS }), -1, true);
  }, [opacity]);
  const pulse = useAnimatedStyle(() => ({ opacity: opacity.value }));
  return (
    <View
      style={styles.card}
      accessibilityLabel={t('deck.waiting')}
      accessibilityState={{ busy: true }}
      testID="deck-skeleton"
    >
      <Animated.View style={[styles.photo, pulse]} />
      <View style={styles.chips}>
        {Array.from({ length: SIZE_CHIPS }, (_, index) => (
          <Animated.View key={index} style={[styles.chip, pulse]} />
        ))}
      </View>
      <View style={styles.bottom}>
        <View style={styles.lines}>
          <Animated.View style={[styles.line, styles.lineLong, pulse]} />
          <Animated.View style={[styles.line, styles.lineShort, pulse]} />
        </View>
        <Animated.View style={[styles.price, pulse]} />
      </View>
    </View>
  );
}

// As in the screen: the card with the swipe card's 22 corners, padded 18 with 12 between rows.
const useStyles = makeStyles((c) => ({
  card: { flex: 1, borderRadius: radii.xl, backgroundColor: c.skeletonCard, padding: 18, gap: 12 },
  photo: { flex: 1, borderRadius: radii.lg, backgroundColor: c.skeletonBlock },
  chips: { flexDirection: 'row', gap: 6 },
  chip: { width: 38, height: 28, borderRadius: radii.pill, backgroundColor: c.skeletonBlock },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  lines: { gap: 8 },
  line: { borderRadius: 6, backgroundColor: c.skeletonBlock },
  lineLong: { width: 160, height: 16 },
  lineShort: { width: 110, height: 14 },
  price: { width: 96, height: 30, borderRadius: radii.size, backgroundColor: c.skeletonBlock },
}));
