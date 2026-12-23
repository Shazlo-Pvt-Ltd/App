import { Text as NativeText, type TextProps as NativeTextProps } from 'react-native';

import { useColors } from '../theme/hooks';
import { typography, type ColorToken, type TypographyVariant } from '../tokens';

export interface TextProps extends NativeTextProps {
  variant?: TypographyVariant;
  color?: ColorToken;
}

/** All app text goes through this, so type and colour come only from tokens, in the active theme. */
export function Text({ variant = 'body', color = 'textPrimary', style, ...rest }: TextProps) {
  const c = useColors();
  return <NativeText {...rest} style={[typography[variant], { color: c[color] }, style]} />;
}
