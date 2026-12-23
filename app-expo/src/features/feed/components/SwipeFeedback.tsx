import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, type SharedValue } from 'react-native-reanimated';

import { useTranslation } from '../../../lib/i18n';
import { fontFamily, Icon, makeStyles, radii, Text, type IconName } from '../../../ui';
import { dimOpacity, MARKED_SWIPES, markOpacity, markScale, type MarkedSwipe } from '../domain/swipeFeedback';

export interface SwipeFeedbackProps {
  /** The card's offset from the middle and its size: useSwipeCard's. */
  translateX: SharedValue<number>;
  translateY: SharedValue<number>;
  width: SharedValue<number>;
  height: SharedValue<number>;
}

interface Mark {
  icon: IconName;
  filled: boolean;
  /** The swipe lesson's word for the same swipe, so the deck and the lesson say the same. */
  label: string;
}

/** The lesson's stamps (S-02 to S-05) name the same swipes: LIKE, PASS and CLOSET. */
const MARKS: Readonly<Record<MarkedSwipe, Mark>> = {
  LIKE: { icon: 'heart', filled: true, label: 'lesson.stamp.like' },
  DISLIKE: { icon: 'x', filled: false, label: 'lesson.stamp.pass' },
  SAVE: { icon: 'bookmark', filled: true, label: 'lesson.stamp.save' },
};

/**
 * What the top card shows while a finger drags it (book A-SW-06 · 1 and A-SW-07 · 1; the legacy
 * app's dim and centred mark, refined): a dim over the card and, in its middle, a white mark in a
 * thin white ring with its word under it. Both fade in with distance and are full at the release
 * threshold; right shows the heart (LIKE), left the X (PASS) over a lighter dim, down the bookmark
 * (CLOSET). Up shows nothing, as in the legacy app. It follows the card on the UI thread, so it
 * fades out as the card springs back. It takes no touches and screen readers never hear it.
 */
export function SwipeFeedback({ translateX, translateY, width, height }: SwipeFeedbackProps) {
  const styles = useStyles();
  const dimStyle = useAnimatedStyle(() => ({
    opacity: dimOpacity(translateX.value, translateY.value, width.value, height.value),
  }));
  return (
    <View
      style={styles.overlay}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="swipe-feedback"
    >
      <Animated.View style={[StyleSheet.absoluteFill, styles.dim, dimStyle]} testID="swipe-feedback-dim" />
      {MARKED_SWIPES.map((mark) => (
        <SwipeMark
          key={mark}
          mark={mark}
          translateX={translateX}
          translateY={translateY}
          width={width}
          height={height}
        />
      ))}
    </View>
  );
}

interface SwipeMarkProps extends SwipeFeedbackProps {
  mark: MarkedSwipe;
}

function SwipeMark({ mark, translateX, translateY, width, height }: SwipeMarkProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const reduceMotion = useReducedMotion();
  const { icon, filled, label } = MARKS[mark];
  const style = useAnimatedStyle(() => {
    const opacity = markOpacity(mark, translateX.value, translateY.value, width.value, height.value);
    return { opacity, transform: [{ scale: markScale(opacity, reduceMotion) }] };
  });
  return (
    <View style={styles.centre} testID={`swipe-mark-${mark}`}>
      <Animated.View style={[styles.mark, style]}>
        <Icon name={icon} filled={filled} size={ICON_DP} color="textOnPhoto" />
        <Text variant="strong" color="textOnPhoto" numberOfLines={1} style={styles.label}>
          {t(label)}
        </Text>
      </Animated.View>
    </View>
  );
}

/** The ring (book A-SW-06 · 1: about 88 across) and the glyph in it. */
const RING_DP = 88;
const RING_STROKE_DP = 2;
const ICON_DP = 40;
/** The word sits in a box this wide, centred under the ring, so the ring stays in the card's middle. */
const LABEL_BOX_DP = 200;

// The card is a photo in both themes, so every colour here is a fixed on-photo one: the dim and the
// ring's fill are swipeDim, the ring, glyph and word textOnPhoto. The word is the lesson's (bold,
// spaced capitals), 10 under the ring.
const useStyles = makeStyles((c) => ({
  overlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: radii.xl, overflow: 'hidden' },
  dim: { backgroundColor: c.swipeDim },
  centre: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mark: {
    width: RING_DP,
    height: RING_DP,
    borderRadius: RING_DP / 2,
    borderWidth: RING_STROKE_DP,
    borderColor: c.textOnPhoto,
    backgroundColor: c.swipeDim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: {
    position: 'absolute',
    top: RING_DP + 10,
    left: (RING_DP - LABEL_BOX_DP) / 2,
    width: LABEL_BOX_DP,
    textAlign: 'center',
    fontFamily: fontFamily.bold,
    lineHeight: 18,
    letterSpacing: 2.4,
  },
}));
