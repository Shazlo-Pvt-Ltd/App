import { leanOf, leanProgress, SIDE_DISTANCE_SHARE, UP_DISTANCE_SHARE } from '../domain/classifySwipe';
import {
  dimOpacity,
  MARK_START_SCALE,
  MARKED_SWIPES,
  markOpacity,
  markScale,
  PASS_DIM_SHARE,
} from '../domain/swipeFeedback';

/** The deck card's size on a common phone; the thresholds scale with it. */
const W = 358;
const H = 600;
const SIDE = W * SIDE_DISTANCE_SHARE;
const DOWN = H * UP_DISTANCE_SHARE;

describe('leanOf', () => {
  it('names the way a held card leans, with the release split of classifySwipe', () => {
    expect(leanOf(0, 0)).toBeNull();
    expect(leanOf(40, 10)).toBe('LIKE');
    expect(leanOf(-40, 10)).toBe('DISLIKE');
    expect(leanOf(10, -40)).toBe('CART');
    expect(leanOf(10, 40)).toBe('SAVE');
    // A diagonal like is still a like.
    expect(leanOf(40, 40)).toBe('LIKE');
  });
});

describe('leanProgress', () => {
  it('runs from 0 at rest to 1 at the release threshold, and stays at 1 beyond it', () => {
    expect(leanProgress(0, 0, W, H)).toBe(0);
    expect(leanProgress(SIDE / 2, 0, W, H)).toBeCloseTo(0.5);
    expect(leanProgress(-SIDE, 0, W, H)).toBe(1);
    expect(leanProgress(SIDE * 3, 0, W, H)).toBe(1);
    expect(leanProgress(0, DOWN / 4, W, H)).toBeCloseTo(0.25);
  });

  it('gives 0 before the card has been measured to a size', () => {
    expect(leanProgress(50, 0, 0, 0)).toBe(0);
  });
});

describe('the drag feedback', () => {
  it('fades the dim in with distance, full at the threshold for a like and a save', () => {
    expect(dimOpacity(0, 0, W, H)).toBe(0);
    expect(dimOpacity(SIDE / 2, 0, W, H)).toBeCloseTo(0.5);
    expect(dimOpacity(SIDE, 0, W, H)).toBe(1);
    expect(dimOpacity(0, DOWN, W, H)).toBe(1);
  });

  it('dims a pass less than a like', () => {
    expect(dimOpacity(-SIDE, 0, W, H)).toBeCloseTo(PASS_DIM_SHARE);
    expect(PASS_DIM_SHARE).toBeLessThan(1);
  });

  it('shows only the mark of the way the card leans, fading in with distance', () => {
    expect(markOpacity('LIKE', SIDE / 2, 0, W, H)).toBeCloseTo(0.5);
    expect(markOpacity('DISLIKE', SIDE / 2, 0, W, H)).toBe(0);
    expect(markOpacity('SAVE', SIDE / 2, 0, W, H)).toBe(0);

    expect(markOpacity('DISLIKE', -SIDE, 0, W, H)).toBe(1);
    expect(markOpacity('LIKE', -SIDE, 0, W, H)).toBe(0);

    expect(markOpacity('SAVE', 0, DOWN, W, H)).toBe(1);
    expect(markOpacity('LIKE', 0, DOWN, W, H)).toBe(0);
  });

  it('draws nothing on an up-drag, as the legacy app did', () => {
    expect(MARKED_SWIPES).toEqual(['LIKE', 'DISLIKE', 'SAVE']);
    expect(dimOpacity(0, -H, W, H)).toBe(0);
    for (const mark of MARKED_SWIPES) expect(markOpacity(mark, 0, -H, W, H)).toBe(0);
  });

  it('is gone once the card is back in the middle', () => {
    expect(dimOpacity(0, 0, W, H)).toBe(0);
    for (const mark of MARKED_SWIPES) expect(markOpacity(mark, 0, 0, W, H)).toBe(0);
  });

  it('grows the mark with its opacity, but not under Reduce Motion', () => {
    expect(markScale(0, false)).toBe(MARK_START_SCALE);
    expect(markScale(1, false)).toBe(1);
    expect(markScale(0, true)).toBe(1);
    expect(markScale(0.5, true)).toBe(1);
  });
});
