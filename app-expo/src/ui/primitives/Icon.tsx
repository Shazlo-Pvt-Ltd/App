import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps } from 'react';

import { useColors } from '../theme/hooks';
import type { ColorToken } from '../tokens';

/** Any Ionicons glyph name. Button and Pill still take these, so existing callers keep working. */
export type IoniconName = ComponentProps<typeof Ionicons>['name'];
type MciName = ComponentProps<typeof MaterialCommunityIcons>['name'];
type FeatherName = ComponentProps<typeof Feather>['name'];

/**
 * Where each kit glyph comes from. `filled` is the solid Ionicons version, used for active tabs, the
 * golden star and the card's share arrow.
 */
type Glyph =
  | { family: 'ionicons'; name: IoniconName; filled?: IoniconName }
  | { family: 'mci'; name: MciName }
  | { family: 'feather'; name: FeatherName };

/**
 * The kit's 39 line icons (page "00 · Cover & Kit", KIT-ICONS 1 to 39), drawn with the closest
 * @expo/vector-icons glyph. The kit is a custom set on a 24 grid with a 1.6 stroke. Exact copies need
 * react-native-svg and a new native build, so every glyph choice lives here and a later switch to SVGs
 * changes only this file. Feather's 2px stroke is a little heavier than the kit's.
 */
const GLYPHS = {
  bookmark: { family: 'ionicons', name: 'bookmark-outline', filled: 'bookmark' },
  heart: { family: 'ionicons', name: 'heart-outline', filled: 'heart' },
  bag: { family: 'ionicons', name: 'bag-outline', filled: 'bag' },
  x: { family: 'ionicons', name: 'close' },
  plus: { family: 'ionicons', name: 'add' },
  // Not one of the kit's 39: the bag's quantity stepper.
  minus: { family: 'ionicons', name: 'remove' },
  back: { family: 'ionicons', name: 'chevron-back' },
  chevR: { family: 'ionicons', name: 'chevron-forward' },
  arrowR: { family: 'ionicons', name: 'arrow-forward' },
  arrowL: { family: 'ionicons', name: 'arrow-back' },
  arrowU: { family: 'ionicons', name: 'arrow-up' },
  arrowD: { family: 'ionicons', name: 'arrow-down' },
  // The kit draws two slider lines; the fonts have three at best.
  filter: { family: 'ionicons', name: 'options-outline' },
  star: { family: 'ionicons', name: 'star-outline', filled: 'star' },
  share: { family: 'ionicons', name: 'arrow-redo-outline', filled: 'arrow-redo' },
  check: { family: 'ionicons', name: 'checkmark' },
  // A pointing finger. In the swipe lesson (S-02 to S-05) it shows a drag, not a tap.
  hand: { family: 'mci', name: 'hand-pointing-up' },
  // No screen uses pinch; this is the glyph the app had.
  pinch: { family: 'ionicons', name: 'expand-outline' },
  mail: { family: 'ionicons', name: 'mail-outline' },
  refresh: { family: 'ionicons', name: 'refresh' },
  // The design's rotate-left, on S-36's Return items button.
  returns: { family: 'feather', name: 'rotate-ccw' },
  send: { family: 'feather', name: 'send' },
  pencil: { family: 'feather', name: 'edit-2' },
  trash: { family: 'feather', name: 'trash-2' },
  pin: { family: 'ionicons', name: 'location-outline' },
  clock: { family: 'ionicons', name: 'time-outline' },
  box: { family: 'ionicons', name: 'cube-outline' },
  eye: { family: 'ionicons', name: 'eye-outline' },
  wifiOff: { family: 'mci', name: 'wifi-off' },
  signout: { family: 'ionicons', name: 'log-out-outline' },
  doc: { family: 'ionicons', name: 'document-text-outline' },
  help: { family: 'ionicons', name: 'help-circle-outline' },
  // A square bubble with two text lines (ShareSheet's Messages).
  chat: { family: 'mci', name: 'message-text-outline' },
  info: { family: 'ionicons', name: 'information-circle-outline' },
  warn: { family: 'ionicons', name: 'warning-outline' },
  lock: { family: 'ionicons', name: 'lock-closed-outline' },
  image: { family: 'ionicons', name: 'image-outline' },
  more: { family: 'ionicons', name: 'ellipsis-horizontal' },
  search: { family: 'ionicons', name: 'search-outline', filled: 'search' },
  profile: { family: 'ionicons', name: 'person-outline' },
  insta: { family: 'ionicons', name: 'logo-instagram' },
  // Not one of the kit's 39: a half-filled circle for Profile's Appearance row (profile.md), Light, Dark or System.
  contrast: { family: 'ionicons', name: 'contrast-outline' },
} as const satisfies Record<string, Glyph>;

/** The kit's icon names. */
export type IconName = keyof typeof GLYPHS;

/** Whether a name is one of the kit's, rather than an Ionicons glyph. */
export function isIconName(name: string): name is IconName {
  return Object.prototype.hasOwnProperty.call(GLYPHS, name);
}

export interface IconProps {
  name: IconName;
  /** Defaults to 24, the kit's grid. */
  size?: number;
  color?: ColorToken;
  /** The solid version where the kit has one (bookmark, heart, bag, star, share, search). */
  filled?: boolean;
  testID?: string;
}

/** A kit icon. Icons are decoration: the control around one carries the accessible name. */
export function Icon({ name, size = 24, color = 'textPrimary', filled = false, testID }: IconProps) {
  const c = useColors();
  const glyph: Glyph = GLYPHS[name];
  const shared = {
    size,
    color: c[color],
    testID,
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants' as const,
  };
  switch (glyph.family) {
    case 'mci':
      return <MaterialCommunityIcons name={glyph.name} {...shared} />;
    case 'feather':
      return <Feather name={glyph.name} {...shared} />;
    default:
      return <Ionicons name={filled && glyph.filled ? glyph.filled : glyph.name} {...shared} />;
  }
}

/**
 * A kit name drawn through Icon, any other name through Ionicons. Button and Pill use it so their
 * callers can pass either.
 */
export function KitOrIonicon({ name, size, color }: { name: IconName | IoniconName; size: number; color: ColorToken }) {
  const c = useColors();
  if (isIconName(name)) return <Icon name={name} size={size} color={color} />;
  return (
    <Ionicons
      name={name}
      size={size}
      color={c[color]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
