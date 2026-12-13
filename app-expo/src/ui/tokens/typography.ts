/**
 * The type scale of the design screens, set in Inter. On Android an embedded font is addressed by
 * its file name, one file per weight.
 */
import type { TextStyle } from 'react-native';

export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  extrabold: 'Inter_800ExtraBold',
} as const;

/** Sizes and spacing exactly as in the screens' markup (px there, dp here). */
export const typography = {
  /** Screen titles: "Sign in to Shazlo", "How it works". */
  display: { fontFamily: fontFamily.bold, fontSize: 30, lineHeight: 36, letterSpacing: -0.6 },
  /** "Check your inbox!". */
  headline: { fontFamily: fontFamily.bold, fontSize: 28, lineHeight: 34, letterSpacing: -0.5 },
  /** Header titles and the profile name: "Create your account". */
  title: { fontFamily: fontFamily.semibold, fontSize: 24, lineHeight: 29, letterSpacing: -0.3 },
  /** Titles of pages opened from Profile: "About us", "Help and support". */
  pageTitle: { fontFamily: fontFamily.bold, fontSize: 22, lineHeight: 27, letterSpacing: -0.4 },
  /** Card titles: "Still need help?". */
  cardTitle: { fontFamily: fontFamily.bold, fontSize: 18, lineHeight: 22 },
  /** Section headings inside a page: "Made in Ahmedabad". */
  subheading: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 20 },
  /** The opening paragraph of About us. */
  lead: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 24.8 },
  /** Longer paragraphs. */
  paragraph: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 23.25 },
  /** Small capitalised section labels: "COMMON QUESTIONS". */
  sectionLabel: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16, letterSpacing: 0.3 },
  /** Gate titles: "Closets live in your account". */
  gateTitle: { fontFamily: fontFamily.extrabold, fontSize: 26, lineHeight: 31, letterSpacing: -0.5 },
  /** Row labels and larger body text. */
  bodyLarge: { fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 22 },
  body: { fontFamily: fontFamily.regular, fontSize: 14, lineHeight: 19 },
  /** Helper and secondary text. */
  caption: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18 },
  /** Fine print: the "or with email" divider. */
  fine: { fontFamily: fontFamily.regular, fontSize: 12, lineHeight: 16 },
  /** Field labels. */
  label: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16 },
  /** Tip titles and emphasised rows. */
  strong: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20 },
  /** Button labels. */
  button: { fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 20 },
  /** Smaller button labels (Continue with Google, links). */
  buttonSmall: { fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 18 },
  /** How it works' Start swiping. */
  buttonMedium: { fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 21 },
  /** The large buttons of the welcome screen. */
  buttonLarge: { fontFamily: fontFamily.semibold, fontSize: 17, lineHeight: 22 },
  /** The WOMAN / MAN switch in the Discover header. */
  overline: { fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16, letterSpacing: 2 },
  /** The JOIN NOW pill in the Discover header. */
  ctaSmall: { fontFamily: fontFamily.extrabold, fontSize: 12.5, lineHeight: 16, letterSpacing: 1.3 },
  /** JOIN NOW and other capitalised calls to action. */
  cta: { fontFamily: fontFamily.extrabold, fontSize: 15, lineHeight: 20, letterSpacing: 1.4 },
} as const satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof typography;
