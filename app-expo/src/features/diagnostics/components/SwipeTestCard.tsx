import { useState } from 'react';
import { View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useTranslation } from '../../../lib/i18n';
import { makeStyles, radii, spacing, Text } from '../../../ui';

const FLING_DISTANCE_DP = 120;
const FLING_VELOCITY_DP_S = 800;
const FLY_OFF_DP = 600;
const FLY_OFF_MS = 200;

/**
 * P0 spike 5: a card dragged and flung entirely on the UI thread, with one React update per
 * fling. Frame times are read with a Perfetto trace on the reference phone (section 16).
 */
export function SwipeTestCard() {
  const { t } = useTranslation();
  const styles = useStyles();
  const [flings, setFlings] = useState(0);
  const x = useSharedValue(0);
  const y = useSharedValue(0);

  const countFling = () => setFlings((count) => count + 1);

  const pan = usePanGesture({
    onUpdate: (event) => {
      x.value = event.translationX;
      y.value = event.translationY;
    },
    onDeactivate: (event) => {
      const flung = Math.abs(event.translationX) > FLING_DISTANCE_DP || Math.abs(event.velocityX) > FLING_VELOCITY_DP_S;
      if (!flung) {
        x.value = withSpring(0);
        y.value = withSpring(0);
        return;
      }
      x.value = withTiming(
        Math.sign(event.translationX || event.velocityX) * FLY_OFF_DP,
        { duration: FLY_OFF_MS },
        () => {
          x.value = 0;
          y.value = 0;
          scheduleOnRN(countFling);
        },
      );
    },
  });

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { rotate: `${x.value / 20}deg` }],
  }));

  return (
    <View style={styles.area}>
      <GestureDetector gesture={pan}>
        <Animated.View style={[styles.card, cardStyle]}>
          <Text variant="body" color="textOnBrand">
            {t('diagnostics.swipeCard', { count: flings })}
          </Text>
        </Animated.View>
      </GestureDetector>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  area: { height: 240, alignItems: 'center', justifyContent: 'center', marginTop: spacing.lg },
  card: {
    width: 200,
    height: 200,
    borderRadius: radii.lg,
    backgroundColor: c.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
