import { useEffect } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { usePanGesture, type PanGesture } from 'react-native-gesture-handler';
import { useAnimatedStyle, useSharedValue, withSpring, withTiming, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { classifySwipe } from '../domain/classifySwipe';
import type { SwipeAction } from '../swipe-events/domain/queue';

/** The way a released card leaves: right, left, up or down, named as the swipe queue names them. */
export type SwipeDirection = SwipeAction;

/** What to do with a released card: send it off the screen, or bring it back to the middle. */
export type ReleaseOutcome = 'fly' | 'spring';

/** How far a card flies off, and how long that takes. The deck's values. */
export const FLY_OFF_DP = 700;
export const FLY_OFF_MS = 220;
/** The deck's tilt: a card turns 1/20 of a degree for each dp it moves sideways. */
export const TILT_DEG_PER_DP = 1 / 20;

/** The default for flyAtOnce: every release is asked about first. */
const ASK_EVERY_WAY: readonly SwipeDirection[] = [];

export interface SwipeCardOptions {
  /** False ignores fingers, for example while the card's back shows. Turning it off mid-drag brings the card back. */
  enabled: boolean;
  /**
   * Called on the JS thread when a finger lets go, with the way the release points: null for a
   * drag too short or too slow to count, or one the system cancelled. 'fly' sends the card off
   * that way; 'spring' brings it back. A null release is already on its way back when this is
   * called, so its answer is ignored. Not called for the flyAtOnce ways.
   */
  onRelease: (direction: SwipeDirection | null) => ReleaseOutcome;
  /** Called on the JS thread once the card has left the screen. */
  onFlown: (direction: SwipeDirection) => void;
  /** Called on the JS thread when a finger starts moving the card. */
  onGrab?: () => void;
  /**
   * Ways a release flies off at once on the UI thread, without asking onRelease: the deck's like
   * and pass never wait for React. Defaults to none.
   */
  flyAtOnce?: readonly SwipeDirection[];
  /** Degrees per dp of sideways movement. Defaults to the deck's 1/20. */
  tiltPerDp?: number;
  /** The pan's test id, so tests can drive it with createGestureController. */
  testID?: string;
}

export interface SwipeCard {
  /** Goes on the GestureDetector around the card. */
  gesture: PanGesture;
  /** Goes on the Animated.View that moves: the finger's offset and the tilt that follows it. */
  animatedStyle: ReturnType<typeof useAnimatedStyle>;
  /** Goes on the same view; the release thresholds scale with the card's measured size. */
  onLayout: (event: LayoutChangeEvent) => void;
  /** Sends the card off the screen without a finger, as a screen reader's action does. */
  flyOff: (direction: SwipeDirection) => void;
  /** Brings the card back to the middle, for example after a swipe was refused. */
  springBack: () => void;
  translateX: SharedValue<number>;
  translateY: SharedValue<number>;
  /** The card's measured size, which the release thresholds (and the drag feedback) scale with. */
  width: SharedValue<number>;
  height: SharedValue<number>;
}

/**
 * A card that follows the finger on the UI thread and, once let go, either flies off the screen
 * or springs back (architecture section 12). The release is classified with classifySwipe, so the
 * thresholds are the deck's. A release that does not count springs back at once, and so does a
 * pan the system cancels. The flyAtOnce ways leave at once; any other way is decided by React
 * through onRelease. While the card is flying, further fingers are ignored. The swipe deck and
 * the swipe lesson both use it.
 */
export function useSwipeCard({
  enabled,
  onRelease,
  onFlown,
  onGrab,
  flyAtOnce = ASK_EVERY_WAY,
  tiltPerDp = TILT_DEG_PER_DP,
  testID,
}: SwipeCardOptions): SwipeCard {
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const width = useSharedValue(1);
  const height = useSharedValue(1);
  const flying = useSharedValue(false);

  function springBack(): void {
    flying.value = false;
    translateX.value = withSpring(0);
    translateY.value = withSpring(0);
  }

  /** On the JS thread, after the card has left. */
  function flown(direction: SwipeDirection): void {
    onFlown(direction);
  }

  /** A worklet, so a release can start it on the UI thread; called from JS, it runs there. */
  function flyOff(direction: SwipeDirection): void {
    'worklet';
    flying.value = true;
    const done = (finished?: boolean) => {
      'worklet';
      if (finished) scheduleOnRN(flown, direction);
    };
    if (direction === 'CART' || direction === 'SAVE') {
      translateX.value = withTiming(0, { duration: FLY_OFF_MS });
      translateY.value = withTiming(direction === 'CART' ? -FLY_OFF_DP : FLY_OFF_DP, { duration: FLY_OFF_MS }, done);
      return;
    }
    // Sideways, the card keeps the height the finger left it at, as in the deck.
    translateX.value = withTiming((direction === 'LIKE' ? 1 : -1) * FLY_OFF_DP, { duration: FLY_OFF_MS }, done);
  }

  /** On the JS thread, with the release's direction: the caller decides whether it flies. */
  function release(direction: SwipeDirection | null): void {
    const outcome = onRelease(direction);
    // A release that does not count started back on the UI thread already.
    if (direction === null) return;
    if (outcome === 'fly') flyOff(direction);
    else springBack();
  }

  function grab(): void {
    onGrab?.();
  }

  const gesture = usePanGesture({
    testID,
    enabled,
    // One finger swipes. A second finger fails a pan that has not started and cancels one that has,
    // which brings the card back: two fingers are the photo's pinch, never a swipe.
    maxPointers: 1,
    onActivate: () => {
      if (flying.value) return;
      scheduleOnRN(grab);
    },
    onUpdate: (event) => {
      if (flying.value) return;
      translateX.value = event.translationX;
      translateY.value = event.translationY;
    },
    onDeactivate: (event) => {
      if (flying.value) return;
      const direction = event.canceled
        ? null
        : classifySwipe({
            translationX: event.translationX,
            translationY: event.translationY,
            velocityX: event.velocityX,
            velocityY: event.velocityY,
            width: width.value,
            height: height.value,
          });
      if (direction !== null && flyAtOnce.includes(direction)) {
        flyOff(direction);
        return;
      }
      if (direction === null) {
        // Nothing to decide: the card heads back now, and the caller still hears of it.
        translateX.value = withSpring(0);
        translateY.value = withSpring(0);
      }
      scheduleOnRN(release, direction);
    },
  });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { rotate: `${translateX.value * tiltPerDp}deg` },
    ],
  }));

  function onLayout(event: LayoutChangeEvent): void {
    width.value = event.nativeEvent.layout.width;
    height.value = event.nativeEvent.layout.height;
  }

  // Turned off mid-drag, the card comes back to the middle. On a phone the pan is cancelled too,
  // which onDeactivate takes as a release that does not count.
  useEffect(() => {
    if (enabled || flying.get()) return;
    translateX.set(withSpring(0));
    translateY.set(withSpring(0));
  }, [enabled, flying, translateX, translateY]);

  return { gesture, animatedStyle, onLayout, flyOff, springBack, translateX, translateY, width, height };
}
