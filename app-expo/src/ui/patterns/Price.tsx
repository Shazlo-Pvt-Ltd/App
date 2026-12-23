import { formatPaise } from '../../lib/money';
import { Text, type TextProps } from '../primitives/Text';

export interface PriceProps extends Omit<TextProps, 'children'> {
  paise: number;
}

/** Shows a Core-computed amount; never computes one. */
export function Price({ paise, variant = 'label', ...rest }: PriceProps) {
  return (
    <Text variant={variant} {...rest}>
      {formatPaise(paise)}
    </Text>
  );
}
