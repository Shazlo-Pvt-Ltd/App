/**
 * Type scale on the live app's serif, STIX Two Text, embedded by the expo-font plugin.
 * On Android an embedded font is addressed by its file name.
 */
import type { TextStyle } from 'react-native';

export const fontFamily = {
  regular: 'STIXTwoTextRegular',
  medium: 'STIXTwoText-Medium',
  bold: 'STIXTwoTextBold',
  italic: 'STIXTwoTextItalic',
} as const;

export const typography = {
  display: { fontFamily: fontFamily.bold, fontSize: 32, lineHeight: 38 },
  title: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 30 },
  heading: { fontFamily: fontFamily.medium, fontSize: 18, lineHeight: 24 },
  body: { fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 22 },
  caption: { fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 18 },
  label: { fontFamily: fontFamily.medium, fontSize: 15, lineHeight: 20 },
} as const satisfies Record<string, TextStyle>;

export type TypographyVariant = keyof typeof typography;
