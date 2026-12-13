import { Text as NativeText, type TextProps as NativeTextProps } from 'react-native';

import { colors, typography, type ColorToken, type TypographyVariant } from '../tokens';

export interface TextProps extends NativeTextProps {
  variant?: TypographyVariant;
  color?: ColorToken;
}

/** All app text goes through this, so type and colour come only from tokens. */
export function Text({ variant = 'body', color = 'textPrimary', style, ...rest }: TextProps) {
  return <NativeText {...rest} style={[typography[variant], { color: colors[color] }, style]} />;
}
