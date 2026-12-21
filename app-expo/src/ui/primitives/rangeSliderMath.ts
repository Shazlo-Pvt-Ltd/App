/**
 * The arithmetic of RangeSlider, kept pure so it can be tested on its own. Each function is also a
 * worklet: the slider calls them on the UI thread while a finger drags a thumb.
 *
 * Values sit on a grid of `step` counted from `min`; `max` is always reachable, even when the range
 * is not a whole number of steps.
 */

/** A low and a high value, in order. */
export interface RangePair {
  low: number;
  high: number;
}

/** Which thumb moved, so it is the one that stops at the other. */
export type RangeThumb = 'low' | 'high';

/** Keeps a number between two bounds. */
function clamp(value: number, min: number, max: number): number {
  'worklet';
  return Math.min(Math.max(value, min), max);
}

/** The grid value nearest to `value`, or `max` when that is nearer, kept between the bounds. */
export function snapToStep(value: number, min: number, max: number, step: number): number {
  'worklet';
  if (max <= min) return min;
  const bounded = clamp(value, min, max);
  if (!(step > 0)) return bounded;
  const snapped = min + Math.round((bounded - min) / step) * step;
  const nearest = max - bounded < Math.abs(bounded - snapped) ? max : snapped;
  return clamp(nearest, min, max);
}

/** The value at a distance along the track, snapped to the step and kept between the bounds. */
export function valueAt(offset: number, width: number, min: number, max: number, step: number): number {
  'worklet';
  if (!(width > 0) || max <= min) return min;
  const ratio = clamp(offset / width, 0, 1);
  return snapToStep(min + ratio * (max - min), min, max, step);
}

/** How far along the track a value sits, from 0 at `min` to `width` at `max`. */
export function offsetOf(value: number, width: number, min: number, max: number): number {
  'worklet';
  if (!(width > 0) || max <= min) return 0;
  return ((clamp(value, min, max) - min) / (max - min)) * width;
}

/**
 * Both values snapped to the step and kept in order: min <= low <= high <= max. A thumb never
 * crosses the other; the one that moved (the low one unless told) stops where the other is.
 */
export function clampPair(
  low: number,
  high: number,
  min: number,
  max: number,
  step: number,
  moved: RangeThumb = 'low',
): RangePair {
  'worklet';
  const nextLow = snapToStep(low, min, max, step);
  const nextHigh = snapToStep(high, min, max, step);
  if (nextLow <= nextHigh) return { low: nextLow, high: nextHigh };
  return moved === 'low' ? { low: nextHigh, high: nextHigh } : { low: nextLow, high: nextLow };
}
