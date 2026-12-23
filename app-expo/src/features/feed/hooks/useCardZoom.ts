import { useEffect } from 'react';
import { usePinchGesture, type PinchGesture } from 'react-native-gesture-handler';
import { useReducedMotion, useSharedValue, withSpring, type SharedValue } from 'react-native-reanimated';

import { PHOTO_REST_SCALE, photoZoomScale } from '../../../ui';

export interface CardZoomOptions {
  /** False ignores pinches, for example while the card's back shows; turning it off resets the photo. */
  enabled: boolean;
  /** The pinch's test id, so tests can drive it with createGestureController. */
  testID?: string;
}

export interface CardZoom {
  /** Composed with the card's pan on the card's GestureDetector. */
  gesture: PinchGesture;
  /** The photo's scale: ProductCardFront's photoZoom. */
  scale: SharedValue<number>;
}

/**
 * The deck card photo's pinch (book A-SW-05 · 1, the legacy app's pinch, refined): two fingers
 * scale the photo inside the card, never below its own size, and it springs back the moment they
 * let go. Under Reduce Motion the spring does not overshoot. All on the UI thread.
 */
export function useCardZoom({ enabled, testID }: CardZoomOptions): CardZoom {
  const reduceMotion = useReducedMotion();
  const scale = useSharedValue(PHOTO_REST_SCALE);

  const gesture = usePinchGesture({
    testID,
    enabled,
    onUpdate: (event) => {
      scale.value = photoZoomScale(event.scale);
    },
    // Also after a pinch the system cancelled, or one that never started: the photo always returns.
    onFinalize: () => {
      scale.value = withSpring(PHOTO_REST_SCALE, { overshootClamping: reduceMotion });
    },
  });

  // Turned over mid-pinch, the photo is back at rest when the front shows again.
  useEffect(() => {
    if (!enabled) scale.set(PHOTO_REST_SCALE);
  }, [enabled, scale]);

  return { gesture, scale };
}
