import { useEffect, useRef, useState } from 'react';
import {
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { makeStyles } from '../theme';
import { clampPair, offsetOf, snapToStep, valueAt, type RangeThumb } from './rangeSliderMath';

export interface RangeSliderProps {
  /** The lowest value the slider offers. */
  min: number;
  /** The highest value the slider offers. */
  max: number;
  /** Values move in these steps, counted from min (S-16: ₹100). */
  step: number;
  /** The left thumb's value. */
  low: number;
  /** The right thumb's value. */
  high: number;
  /** While a thumb moves, with both values; called only when a value changes. */
  onChange: (low: number, high: number) => void;
  /** Once a drag ends, or after a screen reader's step, with both values. */
  onChangeEnd?: (low: number, high: number) => void;
  /** What a screen reader calls the left thumb, for example "Minimum price". */
  lowLabel: string;
  /** What a screen reader calls the right thumb, for example "Maximum price". */
  highLabel: string;
  /** A value as a screen reader says it, for example "₹3,000". */
  formatValue: (value: number) => string;
  style?: StyleProp<ViewStyle>;
  /** Names the slider; its pan is `${testID}-pan`, its thumbs `${testID}-low` and `${testID}-high`. */
  testID?: string;
}

/** The track runs 11 in from each side of the slider (x27 to x363 on S-16's 358 content width). */
const TRACK_INSET_DP = 11;
const TRACK_HEIGHT_DP = 3;
const THUMB_DP = 20;
const THUMB_RING_DP = 2;
/** Each thumb sits in a 44 box, and the slider is as high, so the whole row takes a finger. */
const TOUCH_DP = 44;
/**
 * A finger that lands about as near to one thumb as to the other (within this much) gives no answer,
 * as when the thumbs sit together or the finger lands midway between them.
 */
const TIE_DP = 2;
/** A finger must move this far sideways before it drags; this far up or down first, and it scrolls instead. */
const ACTIVE_OFFSET_X: [number, number] = [-4, 4];
const FAIL_OFFSET_Y: [number, number] = [-16, 16];

/** Which thumb a finger holds, as numbers so the UI thread can keep it in a shared value. */
const NONE = 0;
const LOW = 1;
const HIGH = 2;

/**
 * The design's price slider (S-16): a 3-high grey track, the span between the two thumbs in navy,
 * and two white 20 thumbs with a 2 navy ring. A thumb follows the finger on the UI thread and
 * stops at the other; the values snap to the step and are reported only when they change.
 *
 * One pan covers the whole row and takes the thumb nearer to where the finger landed, so a thumb
 * at either end is still easy to take, and a narrow range can be narrowed further, even where the
 * thumbs overlap. Only when the finger lands about as near to one as to the other (the thumbs sit
 * together, or it lands midway) does the way it moves decide: left takes the low thumb, right the
 * high one. For a screen reader each thumb is an adjustable control that moves one step at a time.
 */
export function RangeSlider({
  min,
  max,
  step,
  low,
  high,
  onChange,
  onChangeEnd,
  lowLabel,
  highLabel,
  formatValue,
  style,
  testID,
}: RangeSliderProps) {
  const styles = useStyles();
  const [trackWidth, setTrackWidth] = useState(0);
  const pair = clampPair(low, high, min, max, step);

  const lowValue = useSharedValue(pair.low);
  const highValue = useSharedValue(pair.high);
  const lowOffset = useSharedValue(offsetOf(pair.low, trackWidth, min, max));
  const highOffset = useSharedValue(offsetOf(pair.high, trackWidth, min, max));
  const width = useSharedValue(trackWidth);
  const held = useSharedValue(NONE);
  const grabbedAt = useSharedValue(0);

  // The JS side of a drag. The callbacks are read when they are called, so a parent's new
  // callbacks reach a drag already under way.
  const callbacks = useRef({ onChange, onChangeEnd });
  useEffect(() => {
    callbacks.current = { onChange, onChangeEnd };
  });
  const dragging = useRef(false);
  const [settled, setSettled] = useState(0);

  function dragStarted(): void {
    dragging.current = true;
  }

  function changed(nextLow: number, nextHigh: number): void {
    callbacks.current.onChange(nextLow, nextHigh);
  }

  function dragEnded(nextLow: number, nextHigh: number): void {
    dragging.current = false;
    callbacks.current.onChangeEnd?.(nextLow, nextHigh);
    setSettled((count) => count + 1);
  }

  /** Moves the held thumb to a distance along the track, short of the other thumb. */
  function moveHeld(offset: number): void {
    'worklet';
    if (held.value === LOW) {
      const next = Math.min(Math.max(offset, 0), highOffset.value);
      lowOffset.value = next;
      const value = Math.min(valueAt(next, width.value, min, max, step), highValue.value);
      if (value !== lowValue.value) {
        lowValue.value = value;
        scheduleOnRN(changed, value, highValue.value);
      }
      return;
    }
    const next = Math.max(Math.min(offset, width.value), lowOffset.value);
    highOffset.value = next;
    const value = Math.max(valueAt(next, width.value, min, max, step), lowValue.value);
    if (value !== highValue.value) {
      highValue.value = value;
      scheduleOnRN(changed, lowValue.value, value);
    }
  }

  const pan = usePanGesture({
    testID: testID ? `${testID}-pan` : undefined,
    activeOffsetX: ACTIVE_OFFSET_X,
    failOffsetY: FAIL_OFFSET_Y,
    onActivate: (event) => {
      // Where the finger landed, along the track.
      const landed = event.x - event.translationX - TRACK_INSET_DP;
      const fromLow = Math.abs(landed - lowOffset.value);
      const fromHigh = Math.abs(landed - highOffset.value);
      // Thumbs less than TIE_DP apart always tie, so the pair is pulled apart the way the finger moves.
      const tie = Math.abs(fromLow - fromHigh) < TIE_DP;
      const thumb = tie ? (event.translationX < 0 ? LOW : HIGH) : fromLow < fromHigh ? LOW : HIGH;
      held.value = thumb;
      grabbedAt.value = thumb === LOW ? lowOffset.value : highOffset.value;
      scheduleOnRN(dragStarted);
      moveHeld(grabbedAt.value + event.translationX);
    },
    onUpdate: (event) => {
      if (held.value === NONE) return;
      moveHeld(grabbedAt.value + event.translationX);
    },
    onDeactivate: () => {
      if (held.value === NONE) return;
      held.value = NONE;
      // The thumb settles on its value's place, at most half a step from where the finger left it.
      lowOffset.value = offsetOf(lowValue.value, width.value, min, max);
      highOffset.value = offsetOf(highValue.value, width.value, min, max);
      scheduleOnRN(dragEnded, lowValue.value, highValue.value);
    },
  });

  const lowThumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: lowOffset.value }] }));
  const highThumbStyle = useAnimatedStyle(() => ({ transform: [{ translateX: highOffset.value }] }));
  const spanStyle = useAnimatedStyle(() => ({
    left: TRACK_INSET_DP + lowOffset.value,
    width: Math.max(0, highOffset.value - lowOffset.value),
  }));

  // The thumbs follow the values they are given, except while a finger holds one; once it lets go
  // they take the values again, whether or not the parent kept what the drag reported.
  useEffect(() => {
    if (dragging.current) return;
    width.set(trackWidth);
    lowValue.set(pair.low);
    highValue.set(pair.high);
    lowOffset.set(offsetOf(pair.low, trackWidth, min, max));
    highOffset.set(offsetOf(pair.high, trackWidth, min, max));
  }, [pair.low, pair.high, min, max, trackWidth, settled, width, lowValue, highValue, lowOffset, highOffset]);

  function onLayout(event: LayoutChangeEvent): void {
    setTrackWidth(Math.max(0, event.nativeEvent.layout.width - 2 * TRACK_INSET_DP));
  }

  /** A screen reader's step: one step along, never past the other thumb or the bounds. */
  function adjust(thumb: RangeThumb, event: AccessibilityActionEvent): void {
    const { actionName } = event.nativeEvent;
    if (actionName !== 'increment' && actionName !== 'decrement') return;
    const delta = actionName === 'increment' ? step : -step;
    const current = thumb === 'low' ? pair.low : pair.high;
    const moved = snapToStep(current + delta, min, max, step);
    const next =
      thumb === 'low'
        ? clampPair(moved, pair.high, min, max, step, 'low')
        : clampPair(pair.low, moved, min, max, step, 'high');
    if (next.low === pair.low && next.high === pair.high) return;
    onChange(next.low, next.high);
    onChangeEnd?.(next.low, next.high);
  }

  const measured = trackWidth > 0;

  function thumb(which: RangeThumb) {
    const value = which === 'low' ? pair.low : pair.high;
    return (
      <Animated.View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={which === 'low' ? lowLabel : highLabel}
        accessibilityValue={{ min, max, now: value, text: formatValue(value) }}
        accessibilityActions={ADJUST_ACTIONS}
        onAccessibilityAction={(event) => adjust(which, event)}
        testID={testID ? `${testID}-${which}` : undefined}
        style={[styles.thumbBox, which === 'low' ? lowThumbStyle : highThumbStyle, !measured && styles.hidden]}
      >
        <View style={styles.thumb} />
      </Animated.View>
    );
  }

  return (
    <GestureDetector gesture={pan}>
      <View style={[styles.root, style]} onLayout={onLayout} testID={testID}>
        <View style={styles.track} />
        <Animated.View style={[styles.span, spanStyle, !measured && styles.hidden]} />
        {thumb('low')}
        {thumb('high')}
      </View>
    </GestureDetector>
  );
}

const ADJUST_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

const TRACK_TOP_DP = (TOUCH_DP - TRACK_HEIGHT_DP) / 2;

// Dark (S-16): the track #2E2622, the span amber, the thumbs #1A1512 with an amber ring.
const useStyles = makeStyles((c) => ({
  root: { height: TOUCH_DP, alignSelf: 'stretch' },
  track: {
    position: 'absolute',
    top: TRACK_TOP_DP,
    left: TRACK_INSET_DP,
    right: TRACK_INSET_DP,
    height: TRACK_HEIGHT_DP,
    borderRadius: 2,
    backgroundColor: c.border,
  },
  span: {
    position: 'absolute',
    top: TRACK_TOP_DP,
    height: TRACK_HEIGHT_DP,
    backgroundColor: c.brand,
  },
  // The box is centred on the thumb's place: at min its centre is the track's left end.
  thumbBox: {
    position: 'absolute',
    top: 0,
    left: TRACK_INSET_DP - TOUCH_DP / 2,
    width: TOUCH_DP,
    height: TOUCH_DP,
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumb: {
    width: THUMB_DP,
    height: THUMB_DP,
    borderRadius: THUMB_DP / 2,
    borderWidth: THUMB_RING_DP,
    borderColor: c.brand,
    backgroundColor: c.card,
  },
  // Until the slider is measured the thumbs have nowhere to go, so they wait unseen.
  hidden: { opacity: 0 },
}));
