/**
 * What the top card shows while it is dragged (book A-SW-06 · 1 and A-SW-07 · 1, the legacy app's
 * dim and centred mark, refined): a dim over the card and a mark in its middle, both fading in with
 * distance and full at the release threshold. Right shows the heart, left the X over a lighter dim,
 * down the bookmark (the legacy app's down-drag). Up shows nothing, as in the legacy app. Pure
 * worklets, so the overlay follows the finger on the UI thread.
 */
import type { SwipeAction } from '../swipe-events/domain/queue';
import { leanOf, leanProgress } from './classifySwipe';

/** The ways that draw a mark; up (CART) draws nothing. */
export type MarkedSwipe = Exclude<SwipeAction, 'CART'>;
export const MARKED_SWIPES: readonly MarkedSwipe[] = ['LIKE', 'DISLIKE', 'SAVE'];

/** A pass dims the card less than a like or a save: this share of the full dim. */
export const PASS_DIM_SHARE = 0.6;
/** The mark grows from this size to its full size as the drag nears the threshold. */
export const MARK_START_SCALE = 0.8;

/** How strongly a card held at this offset is dimmed: 0 to 1 of the full dim. */
export function dimOpacity(dx: number, dy: number, width: number, height: number): number {
  'worklet';
  const lean = leanOf(dx, dy);
  if (lean === null || lean === 'CART') return 0;
  const progress = leanProgress(dx, dy, width, height);
  return lean === 'DISLIKE' ? progress * PASS_DIM_SHARE : progress;
}

/** How visible one way's mark is for a card held at this offset: 0 unless the card leans that way. */
export function markOpacity(mark: MarkedSwipe, dx: number, dy: number, width: number, height: number): number {
  'worklet';
  if (leanOf(dx, dy) !== mark) return 0;
  return leanProgress(dx, dy, width, height);
}

/** The mark's size for a given opacity; under Reduce Motion it does not grow. */
export function markScale(opacity: number, reduceMotion: boolean): number {
  'worklet';
  if (reduceMotion) return 1;
  return MARK_START_SCALE + (1 - MARK_START_SCALE) * opacity;
}
