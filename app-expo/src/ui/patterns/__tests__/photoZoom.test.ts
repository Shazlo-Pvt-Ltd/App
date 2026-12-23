import { CAPTION_GONE_AT_SCALE, captionOpacityAt, PHOTO_REST_SCALE, photoZoomScale } from '../photoZoom';

describe('photoZoomScale', () => {
  it('follows the pinch, but never makes the photo smaller than it is at rest', () => {
    expect(photoZoomScale(2)).toBe(2);
    expect(photoZoomScale(1.3)).toBe(1.3);
    expect(photoZoomScale(0.5)).toBe(PHOTO_REST_SCALE);
  });
});

describe('captionOpacityAt', () => {
  it('shows the caption at rest and fades it out as the photo is zoomed', () => {
    expect(captionOpacityAt(PHOTO_REST_SCALE)).toBe(1);
    expect(captionOpacityAt((PHOTO_REST_SCALE + CAPTION_GONE_AT_SCALE) / 2)).toBeCloseTo(0.5);
    expect(captionOpacityAt(CAPTION_GONE_AT_SCALE)).toBe(0);
    expect(captionOpacityAt(3)).toBe(0);
  });

  it('brings it back as the photo springs back, and never past fully shown', () => {
    expect(captionOpacityAt(1.05)).toBeGreaterThan(captionOpacityAt(1.1));
    expect(captionOpacityAt(0.9)).toBe(1);
  });
});
