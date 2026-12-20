/**
 * Which way a released card goes (architecture section 12, step 1). Runs on the UI thread as a
 * worklet, so it is pure and allocation-free.
 *
 * Right is LIKE, left is DISLIKE, up is CART, down is SAVE (to a closet, P4b). A short or slow drag
 * goes back (null). Up and down win only when the drag is more vertical than horizontal, so a
 * diagonal like is still a like.
 */
import type { SwipeAction } from '../swipe-events/domain/queue';

export interface Release {
  translationX: number;
  translationY: number;
  velocityX: number;
  velocityY: number;
  /** The card's own size, so the thresholds scale with the phone. */
  width: number;
  height: number;
}

/** Share of the card's width a sideways drag must cover to count. */
export const SIDE_DISTANCE_SHARE = 0.3;
/** Share of the card's height an upward (or downward) drag must cover to count. */
export const UP_DISTANCE_SHARE = 0.2;
/** A flick this fast counts even when short (dp per second). */
export const FLICK_VELOCITY_DP_S = 800;

export function classifySwipe(release: Release): SwipeAction | null {
  'worklet';
  const { translationX: dx, translationY: dy, velocityX: vx, velocityY: vy } = release;
  const upward = dy < 0 && Math.abs(dy) > Math.abs(dx);
  if (upward) {
    const far = -dy > release.height * UP_DISTANCE_SHARE;
    const fast = vy < -FLICK_VELOCITY_DP_S;
    return far || fast ? 'CART' : null;
  }
  const downward = dy > 0 && Math.abs(dy) > Math.abs(dx);
  if (downward) {
    const far = dy > release.height * UP_DISTANCE_SHARE;
    const fast = vy > FLICK_VELOCITY_DP_S;
    return far || fast ? 'SAVE' : null;
  }
  const far = Math.abs(dx) > release.width * SIDE_DISTANCE_SHARE;
  // A flick counts only in the direction the card was dragged, so a flick back cancels.
  const fast = Math.abs(vx) > FLICK_VELOCITY_DP_S && Math.sign(vx) === Math.sign(dx);
  if (!far && !fast) return null;
  return dx > 0 ? 'LIKE' : 'DISLIKE';
}
