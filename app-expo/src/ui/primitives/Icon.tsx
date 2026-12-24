import { Image } from 'react-native';

import { useColors } from '../theme/hooks';
import type { ColorToken } from '../tokens';
import { KIT_ICONS, type KitPicture } from './kitIcons';

/**
 * The design's icons, drawn from its own shapes and line weights (scripts/kit-icons.py), so no
 * icon font stands in for them. Each picture is white on clear and takes its colour from a token.
 */
export type IconName = keyof typeof KIT_ICONS;

/** The picture drawn nearest to the size asked for, then to the weight; without one, the first listed. */
function pick(name: IconName, size: number, filled: boolean, weight: number | undefined): KitPicture {
  const all: readonly KitPicture[] = KIT_ICONS[name];
  const asked = all.filter((picture) => Boolean(picture.filled) === filled);
  const pool = asked.length > 0 ? asked : all;
  const distance = (picture: KitPicture) =>
    Math.abs(picture.size - size) * 100 + (weight === undefined ? 0 : Math.abs(picture.weight - weight));
  return pool.reduce((best, picture) => (distance(picture) < distance(best) ? picture : best));
}

export interface IconProps {
  name: IconName;
  /** Defaults to 24, the kit's grid. */
  size?: number;
  color?: ColorToken;
  /** The solid version where the design has one (bookmark, heart, bag, star, share); heavier for search. */
  filled?: boolean;
  /** The line's width in dp, where a screen draws the same size heavier or lighter. */
  weight?: number;
  /** Defaults to `icon-<name>`, with `-filled` when filled. */
  testID?: string;
}

/** A kit icon. Icons are decoration: the control around one carries the accessible name. */
export function Icon({ name, size = 24, color = 'textPrimary', filled = false, weight, testID }: IconProps) {
  const c = useColors();
  return (
    <Image
      source={pick(name, size, filled, weight).source}
      fadeDuration={0}
      style={{ width: size, height: size, tintColor: c[color] }}
      testID={testID ?? `icon-${name}${filled ? '-filled' : ''}`}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
