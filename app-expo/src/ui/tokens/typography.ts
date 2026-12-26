/**
 * The type scale of the design screens, set in Inter (order numbers and the version line in Roboto
 * Mono). On Android an embedded font is addressed by
 * its file name, one file per weight.
 */
import type { TextStyle } from 'react-native';

export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  extrabold: 'Inter_800ExtraBold',
  /**
   * Roboto Mono, embedded by the expo-font plugin in app.config.ts. A binary built before the font was
   * added does not have it and draws the default font.
   */
  mono: 'RobotoMono_400Regular',
} as const;

/** Sizes and spacing exactly as in the screens' markup (px there, dp here). */
export const typography = {
  /** Tab titles (the kit's Title): "My Bag", "My Closets", "Liked Stuff". */
  display: { fontFamily: fontFamily.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.4 },
  /** "Sign in", a closet's title, "Review your order", "Your orders". */
  headline: { fontFamily: fontFamily.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.4 },
  /** A store's name in place of the Shazlo logo on its deck, "ZARA" (S-39). */
  storeTitle: { fontFamily: fontFamily.extrabold, fontSize: 28, lineHeight: 34, letterSpacing: 1 },
  /** A store's name too long for one line there, on two: "AHMEDABAD / THREADS". */
  storeTitleLong: { fontFamily: fontFamily.extrabold, fontSize: 13, lineHeight: 16, letterSpacing: 0.5 },
  /** "Check your inbox!", "Mystery coins", "You have seen it all", "Addresses". */
  headlineSmall: { fontFamily: fontFamily.bold, fontSize: 26, lineHeight: 31, letterSpacing: -0.4 },
  /** Gate titles: "Closets live in your account". */
  gateTitle: { fontFamily: fontFamily.bold, fontSize: 26, lineHeight: 31, letterSpacing: -0.4 },
  /** Header titles and the profile name: "Create your account". */
  title: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 29, letterSpacing: -0.4 },
  /** Titles of pages opened from Profile: "About us", "Help and support". */
  pageTitle: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 27, letterSpacing: -0.4 },
  /** Sheet titles (the kit's Heading). */
  heading: { fontFamily: fontFamily.semibold, fontSize: 19, lineHeight: 23 },
  /** Card and sheet section titles, a product's name: "Still need help?". */
  cardTitle: { fontFamily: fontFamily.semibold, fontSize: 18, lineHeight: 22 },
  /** Section headings in About us: "Made in Ahmedabad". */
  subheading: { fontFamily: fontFamily.bold, fontSize: 16, lineHeight: 19 },
  /** The opening paragraph of About us. */
  lead: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 23.2 },
  /** The other paragraphs of About us. */
  paragraph: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 23.2 },
  /** Small capitalised section labels: "COMMON QUESTIONS". */
  sectionLabel: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16, letterSpacing: 0.3 },
  /** Row labels and larger body text. */
  bodyLarge: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22 },
  /** Body text and field text (the kit's Body). */
  body: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 21 },
  /** Unselected segments and "Change filters" (S-16, S-18). */
  bodyMedium: { fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 18 },
  /** Smaller body text. */
  bodySmall: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19 },
  /** Helper and secondary text (the kit's Caption). */
  caption: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18 },
  /** Fine print: the "or with email" divider. */
  fine: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16 },
  /** Field labels. */
  label: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 17 },
  /** The filter pills under Discover's top bar (S-10). */
  labelMedium: { fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 17 },
  /** Tip titles and emphasised rows. */
  strong: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20 },
  /** Button labels. */
  button: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 20 },
  /** Smaller button labels (Continue with Google, links). */
  buttonSmall: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 18 },
  /** The large 54/14 buttons: the swipe lesson's Next and Start swiping. */
  buttonMedium: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 21 },
  /** The large buttons of the welcome screen. */
  buttonLarge: { fontFamily: fontFamily.semibold, fontSize: 17, lineHeight: 22 },
  /** The WOMEN / MEN switch in the Discover header. */
  overline: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16, letterSpacing: 2 },
  /** Order numbers (S-34, S-35, S-36). */
  mono: { fontFamily: fontFamily.mono, fontSize: 13, lineHeight: 16 },
  /** The version line (S-40, S-43). */
  monoSmall: { fontFamily: fontFamily.mono, fontSize: 12, lineHeight: 15 },
} as const satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof typography;
