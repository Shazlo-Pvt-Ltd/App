import { processColor } from 'react-native';

import {
  darkColors,
  darkWashes,
  fontFamily,
  lightColors,
  lightWashes,
  palettes,
  radii,
  typography,
  washPalettes,
  type ColorToken,
  type Wash,
} from '..';

const HEX = /^#[0-9A-F]{6}$/;
const RGBA = /^rgba\(\d{1,3}, \d{1,3}, \d{1,3}, (0|1|0?\.\d+)\)$/;

/** colors.ts as Phase B left it, plus the nine Phase C tokens: no Phase C step may move a light value. */
const LIGHT_PINNED = {
  brand: '#143A5E',
  brandSoft: '#E7EFF6',
  accent: '#FAB62A',
  goldSolid: '#F6C752',
  background: '#FFFFFF',
  surfaceSoft: '#F5F5F7',
  surface: '#F2F2F4',
  border: '#EFEFF2',
  sheetHandle: '#D1D1D6',
  cardPlaceholder: '#EDEDF0',
  cardBack: '#FFFFFF',
  tabBorder: '#EFEFF2',
  borderControl: '#C7C7CC',
  borderButton: '#C7C7CC',
  textPrimary: '#111111',
  textSecondary: '#4A4A50',
  textTertiary: '#6B6B72',
  placeholder: '#8A8A90',
  discountText: '#B7791F',
  textOnBrand: '#FFFFFF',
  soldOut: '#C2413B',
  soldOutText: '#C2413B',
  soldOutSoft: '#FDECEB',
  shippedText: '#2F6EA5',
  returnSoft: '#F6EDE6',
  returnText: '#7A451E',
  viewerSoft: '#FFF4CC',
  blockedFill: '#E5E5EA',
  danger: '#A63A0A',
  success: '#2E7D32',
  backgroundInverse: '#000000',
  card: '#FFFFFF',
  tabBar: '#FFFFFF',
  tabIcon: '#111111',
  tabIconActive: '#143A5E',
  textBrand: '#143A5E',
  badgeText: '#143A5E',
  textOnPhoto: '#FFFFFF',
  textOnWash: '#FFFFFF',
  dividerStrong: 'rgba(17, 17, 17, 0.2)',
  banner: '#143A5E',
  bannerBorder: 'transparent',
  pillBorder: 'transparent',
  dangerStrong: '#A63A0A',
  dangerSoft: '#FDECE6',
  coinText: '#F6C752',
  coin: '#C98A12',
  viewerText: '#7A451E',
  skeletonCard: '#F4F4F6',
  skeletonBlock: '#E6E6EA',
  shippedSoft: '#E8F1FA',
  chipBorder: '#D1D1D6',
  scrim: 'rgba(0, 0, 0, 0.45)',
  toast: 'rgba(17, 17, 17, 0.86)',
  photoControl: 'rgba(255, 255, 255, 0.92)',
  filterPill: 'rgba(255, 255, 255, 0.86)',
  hintPill: 'rgba(255, 255, 255, 0.2)',
  soldOutCover: 'rgba(245, 245, 247, 0.7)',
  inkFixed: '#111111',
  avatar: '#143A5E',
  cardBase: '#111111',
  onPhotoMuted: 'rgba(255, 255, 255, 0.7)',
  onPhotoChipBorder: 'rgba(255, 255, 255, 0.75)',
  onPhotoFaint: 'rgba(255, 255, 255, 0.55)',
  outlineLightBorder: 'rgba(255, 255, 255, 0.6)',
  segmentOn: 'rgba(17, 17, 17, 0.75)',
  segmentOff: 'rgba(17, 17, 17, 0.16)',
  lessonStamp: 'rgba(255, 255, 255, 0.18)',
  lessonFinger: 'rgba(255, 255, 255, 0.95)',
  // The drag feedback's dim (book A-SW-06 · 1): the legacy app's black at 30%.
  swipeDim: 'rgba(0, 0, 0, 0.3)',
  shadowInk: '#111111',
  shadowBlack: '#000000',
  // The nine Phase C tokens: each light value is what the role draws today.
  tile: '#F5F5F7',
  soonChip: '#E7EFF6',
  soonChipText: '#143A5E',
  coinMark: '#7A451E',
  lessonArrow: '#111111',
  blockedText: '#4A4A50',
  toastText: '#FFFFFF',
  guideBox: '#FFFFFF',
  viewerPill: '#FFF4CC',
};

/** dark.md's table (light > dark pair in each comment) plus the nine new tokens. */
const DARK_PINNED = {
  brand: '#FAB62A', // conflicts 4 and 6: #143A5E > #FAB62A
  brandSoft: '#241D19', // conflict 11: #E7EFF6 > #241D19
  accent: '#FAB62A', // unchanged
  goldSolid: '#F6C752', // unchanged
  background: '#0E0B09', // conflict 1: #FFFFFF page > #0E0B09
  surfaceSoft: '#0E0B09', // conflict 10: #F5F5F7 > #0E0B09
  surface: '#241D19', // #F2F2F4 > #241D19
  border: '#2E2622', // #EFEFF2 > #2E2622
  sheetHandle: '#4A3F37', // #D1D1D6 > #4A3F37
  cardPlaceholder: '#241D19', // no pair (D1)
  cardBack: '#1A1512', // conflict 1: #FFFFFF card > #1A1512
  tabBorder: '#2E2622', // #EFEFF2 > #2E2622
  borderControl: '#4A3F37', // #C7C7CC > #4A3F37
  borderButton: '#4A3F37', // #C7C7CC > #4A3F37
  textPrimary: '#FFFCE3', // conflict 7: #111111 > #FFFCE3
  textSecondary: '#D9CFC2', // conflict 12: #4A4A50 > #D9CFC2
  textTertiary: '#B5AA9C', // #6B6B72 > #B5AA9C
  placeholder: '#9A8E80', // #8A8A90 > #9A8E80
  discountText: '#FAB62A', // amber % off
  textOnBrand: '#17120E', // conflicts 2 and 3: #FFFFFF > #17120E
  soldOut: '#E8605A', // conflict 14 (verifier): #C2413B > #E8605A
  soldOutText: '#FF9A94', // conflict 14: #C2413B > #FF9A94
  soldOutSoft: '#241D19', // no pair: dark pill fills (D1)
  shippedText: '#9CC3E6', // #2F6EA5 > #9CC3E6
  returnSoft: '#241D19', // no pair: dark pill fills (D1)
  returnText: '#FFB08A', // no pair (D1)
  viewerSoft: 'rgba(250, 182, 42, 0.16)', // #FFF4CC > #FAB62A at 16%
  blockedFill: '#241D19', // #E5E5EA > #241D19
  danger: '#FFB08A', // conflict 13: #A63A0A > #FFB08A
  success: '#81C784', // no design (D1)
  backgroundInverse: '#000000', // unchanged
  card: '#1A1512', // conflict 1: #FFFFFF > #1A1512
  tabBar: '#17120E', // conflict 1: #FFFFFF > #17120E
  tabIcon: '#FFFCE3', // conflict 9: #111111 > #FFFCE3
  tabIconActive: '#FAB62A', // conflict 4: #143A5E > #FAB62A
  textBrand: '#FFFCE3', // conflict 5: #143A5E > #FFFCE3
  badgeText: '#143A5E', // conflict 5: stays #143A5E on amber
  textOnPhoto: '#FFFFFF', // conflict 2: unchanged on photos
  textOnWash: '#FFFCE3', // conflict 2: #FFFFFF > #FFFCE3
  dividerStrong: '#3A302A', // #111111 at 20% > #3A302A
  banner: '#241D19', // conflict 4: #143A5E > #241D19
  bannerBorder: '#3A302A', // conflict 15: dark only
  pillBorder: '#2E2622', // conflict 15: dark only
  dangerStrong: '#E8875A', // conflict 13: #A63A0A > #E8875A
  dangerSoft: 'rgba(232, 135, 90, 0.16)', // #FDECE6 > #E8875A at 16%
  coinText: '#F6C752', // unchanged
  coin: '#C98A12', // unchanged
  viewerText: '#FAB62A', // no board pair (D1)
  skeletonCard: '#1A1512', // dark.md NEW TOKENS (D1)
  skeletonBlock: '#241D19', // dark.md NEW TOKENS (D1)
  shippedSoft: '#241D19', // #E8F1FA > #241D19
  chipBorder: '#4A3F37', // #D1D1D6 > #4A3F37
  scrim: 'rgba(0, 0, 0, 0.6)', // #000000 at 45% > at 60%
  toast: 'rgba(58, 48, 42, 0.96)', // no pair (D1)
  photoControl: 'rgba(23, 18, 14, 0.88)', // #FFFFFF at 92% > #17120E at 88%
  filterPill: '#1A1512', // #FFFFFF at 86% > #1A1512
  hintPill: 'rgba(255, 255, 255, 0.2)', // unchanged
  soldOutCover: 'rgba(14, 11, 9, 0.62)', // conflict 10: #F5F5F7 at 70% > #0E0B09 at 62%
  inkFixed: '#111111', // unchanged (verifier)
  avatar: '#FAB62A', // conflict 4: #143A5E > #FAB62A
  cardBase: '#111111', // conflict 8: unchanged
  onPhotoMuted: 'rgba(255, 255, 255, 0.7)', // unchanged
  onPhotoChipBorder: 'rgba(255, 255, 255, 0.75)', // unchanged
  onPhotoFaint: 'rgba(255, 255, 255, 0.55)', // unchanged
  outlineLightBorder: 'rgba(255, 255, 255, 0.6)', // unchanged
  segmentOn: 'rgba(17, 17, 17, 0.75)', // unchanged
  segmentOff: 'rgba(17, 17, 17, 0.16)', // unchanged
  lessonStamp: 'rgba(255, 255, 255, 0.18)', // unchanged
  lessonFinger: 'rgba(255, 255, 255, 0.95)', // unchanged
  swipeDim: 'rgba(0, 0, 0, 0.3)', // unchanged: an overlay on the photo
  shadowInk: '#111111', // unchanged
  shadowBlack: '#000000', // unchanged
  tile: '#241D19', // conflict 10: #F5F5F7 tiles > #241D19
  soonChip: '#17120E', // conflict 11: > #17120E
  soonChipText: '#FAB62A', // conflict 5: COMING SOON > #FAB62A
  coinMark: '#7A451E', // unchanged coin drawing
  lessonArrow: '#FAB62A', // conflict 9: #111111 > #FAB62A
  blockedText: '#B5AA9C', // conflict 12: #4A4A50 > #B5AA9C
  toastText: '#FFFCE3', // dark.md NEW TOKENS (D1)
  guideBox: '#241D19', // conflict 1: #FFFFFF > #241D19
  viewerPill: '#241D19', // dark pill fills (D1)
};

const SAME_IN_BOTH: readonly ColorToken[] = [
  'accent',
  'goldSolid',
  'backgroundInverse',
  'badgeText',
  'textOnPhoto',
  'coinText',
  'coin',
  'hintPill',
  'inkFixed',
  'cardBase',
  'onPhotoMuted',
  'onPhotoChipBorder',
  'onPhotoFaint',
  'outlineLightBorder',
  'segmentOn',
  'segmentOff',
  'lessonStamp',
  'lessonFinger',
  'swipeDim',
  'shadowInk',
  'shadowBlack',
  'coinMark',
];

type Rgba = { r: number; g: number; b: number; a: number };

function parse(value: string): Rgba {
  const hex = /^#([0-9A-F]{2})([0-9A-F]{2})([0-9A-F]{2})$/i.exec(value);
  if (hex) {
    const [, r = '', g = '', b = ''] = hex;
    return { r: parseInt(r, 16), g: parseInt(g, 16), b: parseInt(b, 16), a: 1 };
  }
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(value);
  if (rgba) return { r: Number(rgba[1]), g: Number(rgba[2]), b: Number(rgba[3]), a: Number(rgba[4]) };
  throw new Error(`Cannot parse ${value}`);
}

/** Composites an rgba colour over an opaque base. */
function over(top: Rgba, base: Rgba): Rgba {
  const mix = (t: number, b: number) => t * top.a + b * (1 - top.a);
  return { r: mix(top.r, base.r), g: mix(top.g, base.g), b: mix(top.b, base.b), a: 1 };
}

function luminance({ r, g, b }: Rgba): number {
  const channel = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast of `fg` on `bg`; a translucent bg is composited over `base` first. */
function contrast(fg: string, bg: string, base = darkColors.background): number {
  const back = over(parse(bg), parse(base));
  const front = over(parse(fg), back);
  const [a, b] = [luminance(front), luminance(back)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe('colors', () => {
  it('gives the dark palette the same keys as the light one, in the same order', () => {
    expect(Object.keys(darkColors)).toEqual(Object.keys(lightColors));
    expect(palettes.light).toBe(lightColors);
    expect(palettes.dark).toBe(darkColors);
  });

  it('holds only #RRGGBB hex, rgba() or transparent in both palettes', () => {
    for (const [scheme, palette] of Object.entries(palettes)) {
      for (const [name, value] of Object.entries(palette)) {
        const valid = HEX.test(value) || RGBA.test(value) || value === 'transparent';
        expect({ scheme, name, value, valid }).toEqual({ scheme, name, value, valid: true });
      }
    }
  });

  it('keeps every light value', () => {
    expect(lightColors).toEqual(LIGHT_PINNED);
    expect(Object.keys(lightColors)).toEqual(Object.keys(LIGHT_PINNED));
  });

  it('has the dark values of dark.md', () => {
    expect(darkColors).toEqual(DARK_PINNED);
  });

  it('keeps the fixed colours in both themes and changes every other one', () => {
    for (const key of Object.keys(lightColors) as ColorToken[]) {
      const same = processColor(lightColors[key]) === processColor(darkColors[key]);
      expect({ key, same }).toEqual({ key, same: SAME_IN_BOTH.includes(key) });
    }
  });

  it('has the values the design fixed', () => {
    expect(lightColors).toMatchObject({
      danger: '#A63A0A',
      dangerStrong: '#A63A0A',
      borderControl: '#C7C7CC',
      soldOut: '#C2413B',
      border: '#EFEFF2',
      cardBack: '#FFFFFF',
      textBrand: '#143A5E',
      textOnWash: '#FFFFFF',
      tabIconActive: '#143A5E',
    });
  });

  it('fills the warning circle behind the delete icon in a soft rust', () => {
    expect(lightColors.dangerSoft).toBe('#FDECE6');
  });

  it.each<[string, ColorToken, ColorToken, number]>([
    ['text on the page', 'textPrimary', 'background', 18.89],
    ['text on a card', 'textPrimary', 'card', 17.43],
    ['body copy on a card', 'textSecondary', 'card', 11.72],
    ['secondary text on a card', 'textTertiary', 'card', 7.87],
    ['a placeholder on a field', 'placeholder', 'card', 5.6],
    ['an error on the page', 'danger', 'background', 11.0],
    ['sold-out text on a card', 'soldOutText', 'card', 8.83],
    ['the Shipped pill', 'shippedText', 'shippedSoft', 8.93],
    ['a label on a button', 'textOnBrand', 'brand', 10.38],
    ['the bag count on its badge', 'badgeText', 'accent', 6.51],
    ['the toast', 'toastText', 'toast', 12.57],
    ['the blocked checkout bar', 'blockedText', 'blockedFill', 7.21],
    ['the Coming soon chip', 'soonChipText', 'soonChip', 10.38],
    ['a selected chip', 'textBrand', 'brandSoft', 15.98],
    ['% off on a card', 'discountText', 'card', 10.11],
    ['the coin mark on the coin (decorative)', 'coinMark', 'coinText', 4.84],
    ['the SOLD OUT badge', 'textOnBrand', 'soldOut', 5.48],
    ['the destructive button', 'textOnBrand', 'dangerStrong', 7.07],
    ['the lesson arrow on its circle', 'lessonArrow', 'surface', 9.27],
    ['an idle tab icon', 'tabIcon', 'tabBar', 17.91],
    ['the active tab icon', 'tabIconActive', 'tabBar', 10.38],
    ['the return pill', 'returnText', 'returnSoft', 9.3],
    ['the Viewer pill', 'viewerText', 'viewerPill', 9.27],
    ['the sold-out pill', 'soldOutText', 'soldOutSoft', 8.09],
    ['a success line on the page', 'success', 'background', 9.69],
  ])('reads %s in dark (%s on %s >= %s)', (_, fg, bg, floor) => {
    expect(contrast(darkColors[fg], darkColors[bg])).toBeGreaterThanOrEqual(floor);
  });
});

describe('typography', () => {
  it('sets body at 15/400', () => {
    expect(typography.body).toMatchObject({ fontFamily: fontFamily.regular, fontSize: 15 });
  });

  it('sets button labels at 16/600', () => {
    expect(typography.button).toMatchObject({ fontFamily: fontFamily.semibold, fontSize: 16 });
  });

  it('sets field labels at 14/600', () => {
    expect(typography.label).toMatchObject({ fontFamily: fontFamily.semibold, fontSize: 14 });
  });

  it('sets the title in bold', () => {
    expect(typography.title.fontFamily).toBe(fontFamily.bold);
  });

  it('sets unselected segments at 15/500 and the filter pills at 14/500', () => {
    expect(typography.bodyMedium).toMatchObject({ fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 18 });
    expect(typography.labelMedium).toMatchObject({ fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 17 });
  });

  it("sets a store's name at 28/800, spaced 1 apart", () => {
    expect(typography.storeTitle).toEqual({
      fontFamily: fontFamily.extrabold,
      fontSize: 28,
      lineHeight: 34,
      letterSpacing: 1,
    });
  });
});

describe('washes', () => {
  it('gives the deck wash five stops in ascending order between 0 and 1', () => {
    const { colors: stops, locations } = lightWashes.deck;
    expect(stops).toHaveLength(5);
    expect(locations).toHaveLength(5);
    for (const location of locations) {
      expect(location).toBeGreaterThanOrEqual(0);
      expect(location).toBeLessThanOrEqual(1);
    }
    const ascending = [...new Set(locations)].sort((a, b) => a - b);
    expect(ascending).toEqual([...locations]);
  });

  it('flattens the deck wash to ink in dark', () => {
    expect(darkWashes.deck).toEqual({ colors: ['#0E0B09', '#0E0B09'], locations: [0, 1] });
  });

  it('keeps the photo shades and the welcome shade in dark', () => {
    expect(darkWashes.photoShade).toEqual(lightWashes.photoShade);
    expect(darkWashes.photoFade).toEqual(lightWashes.photoFade);
    expect(darkWashes.welcome).toEqual(lightWashes.welcome);
  });

  it('gives both palettes the same washes', () => {
    expect(Object.keys(darkWashes)).toEqual(Object.keys(lightWashes));
    expect(washPalettes.light).toBe(lightWashes);
    expect(washPalettes.dark).toBe(darkWashes);
  });

  it('gives every wash one location per colour, in ascending order', () => {
    for (const palette of Object.values(washPalettes)) {
      for (const wash of Object.values(palette) as Wash[]) {
        expect(wash.locations).toHaveLength(wash.colors.length);
        const sorted = [...wash.locations].sort((a, b) => a - b);
        expect([...wash.locations]).toEqual(sorted);
      }
    }
  });
});

describe('radii', () => {
  it('rounds fields at 10 and sheets at 24', () => {
    expect(radii.field).toBe(10);
    expect(radii.sheet).toBe(24);
  });
});
