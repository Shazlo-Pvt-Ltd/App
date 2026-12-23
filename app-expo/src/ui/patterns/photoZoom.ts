/**
 * The card photo's pinch zoom (book A-SW-05 · 1, the legacy app's pinch, refined): a two-finger pinch
 * scales the photo inside the card, never below its own size, and it springs back on release. The
 * caption fades out while the photo is zoomed and back as it returns. Pure worklets, so both follow
 * the fingers on the UI thread.
 */

/** The photo's scale at rest. */
export const PHOTO_REST_SCALE = 1;
/** The caption is gone once the photo is this much bigger than at rest (1.2 is 20% bigger). */
export const CAPTION_GONE_AT_SCALE = 1.2;

/** The photo's scale for a pinch's scale: as the fingers say, but never smaller than at rest. */
export function photoZoomScale(pinchScale: number): number {
  'worklet';
  return Math.max(PHOTO_REST_SCALE, pinchScale);
}

/** How visible the caption is for a photo at this scale: 1 at rest, 0 from CAPTION_GONE_AT_SCALE. */
export function captionOpacityAt(scale: number): number {
  'worklet';
  const zoomed = (scale - PHOTO_REST_SCALE) / (CAPTION_GONE_AT_SCALE - PHOTO_REST_SCALE);
  return Math.min(1, Math.max(0, 1 - zoomed));
}
