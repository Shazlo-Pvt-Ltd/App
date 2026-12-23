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

/**
 * Which way a card held at this offset leans while the finger is still down: the same split as
 * classifySwipe (up and down win only when the drag is more vertical than horizontal), with no
 * distance or speed needed. null at rest. A worklet, for the drag feedback (book A-SW-06 and
 * A-SW-07, option 1).
 */
export function leanOf(dx: number, dy: number): SwipeAction | null {
  'worklet';
  if (dx === 0 && dy === 0) return null;
  if (Math.abs(dy) > Math.abs(dx)) return dy < 0 ? 'CART' : 'SAVE';
  return dx > 0 ? 'LIKE' : 'DISLIKE';
}

/**
 * How far a held card is toward counting by distance: 0 at rest, 1 at classifySwipe's threshold
 * for the way it leans (a share of the card's width sideways, of its height up or down), and no
 * more beyond it. A worklet, so the drag feedback follows the finger on the UI thread.
 */
export function leanProgress(dx: number, dy: number, width: number, height: number): number {
  'worklet';
  const lean = leanOf(dx, dy);
  if (lean === null) return 0;
  const vertical = lean === 'CART' || lean === 'SAVE';
  const distance = vertical ? Math.abs(dy) : Math.abs(dx);
  const threshold = vertical ? height * UP_DISTANCE_SHARE : width * SIDE_DISTANCE_SHARE;
  if (threshold <= 0) return 0;
  return Math.min(1, distance / threshold);
}
