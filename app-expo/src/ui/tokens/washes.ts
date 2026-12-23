/**
 * Gradient tokens: the colours and stops of each wash, top to bottom, in two palettes with the same keys
 * (lightWashes and darkWashes). Components read the active one through useWashes() from src/ui/theme and pass it
 * straight to Gradient (`<Gradient colors={wash.colors} locations={wash.locations} />`).
 */
import type { ColorScheme } from './colors';

export type Wash = {
  readonly colors: readonly [string, string, ...string[]];
  readonly locations: readonly [number, number, ...number[]];
};

/** The design measures the deck's wash on an 844-high board. */
const BOARD_HEIGHT = 844;

export const lightWashes = {
  /** The lilac wash behind the deck, and only there. Dark: flat #0E0B09. */
  deck: {
    colors: ['#5F5770', '#9C94AC', '#D8D3E0', '#F4F2F7', '#FFFFFF'],
    locations: [0, 110 / BOARD_HEIGHT, 240 / BOARD_HEIGHT, 360 / BOARD_HEIGHT, 480 / BOARD_HEIGHT],
  },
  /**
   * The same wash in slate blue while the deck shows MEN, as the legacy app turned it blue for men
   * (#2c3e50 > #bdc3c7 > white). Each stop keeps the lilac's lightness, with the legacy men's hue (210)
   * and its 1.3x the women's saturation. Dark: flat #0E0B09, like the lilac.
   */
  deckMen: {
    colors: ['#536374', '#90A0AF', '#D1DAE2', '#F1F5F8', '#FFFFFF'],
    locations: [0, 110 / BOARD_HEIGHT, 240 / BOARD_HEIGHT, 360 / BOARD_HEIGHT, 480 / BOARD_HEIGHT],
  },
  /** The dark fade under the text on a card's photo. The same in both themes. */
  photoShade: {
    colors: ['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.5)', 'rgba(0, 0, 0, 0.84)'],
    locations: [0, 0.45, 1],
  },
  /** A short photo fading into the card's dark base (S-25, S-30). The same in both themes. */
  photoFade: {
    colors: ['rgba(17, 17, 17, 0)', '#111111'],
    locations: [0, 1],
  },
  /** The shade over the welcome screen's wall of photos. The same in both themes. */
  welcome: {
    colors: ['rgba(0, 0, 0, 0.35)', 'rgba(0, 0, 0, 0.55)', 'rgba(0, 0, 0, 0.92)'],
    locations: [0, 0.55, 1],
  },
} as const;

export type WashToken = keyof typeof lightWashes;
export type Washes = { readonly [K in WashToken]: Wash };

/** The dark washes: the deck's lilac wash becomes flat ink; photo shades and Welcome never change. */
export const darkWashes = {
  /** dark.md: the lilac wash > flat #0E0B09 (deck.md S-10, start.md S-02, sheets.md S-18). */
  deck: { colors: ['#0E0B09', '#0E0B09'], locations: [0, 1] },
  deckMen: { colors: ['#0E0B09', '#0E0B09'], locations: [0, 1] },
  photoShade: lightWashes.photoShade,
  photoFade: lightWashes.photoFade,
  welcome: lightWashes.welcome,
} as const satisfies Washes;

export const washPalettes: Readonly<Record<ColorScheme, Washes>> = { light: lightWashes, dark: darkWashes };
