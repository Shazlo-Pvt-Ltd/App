import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Text } from '../primitives/Text';
import { makeStyles, useColors } from '../theme';
import { radii, type ColorToken } from '../tokens';
import { initials } from './initials';

/**
 * The design's avatar sizes: the initial's size at each, the ring where it is not 1.5, and how far
 * each face in a row starts after the one before.
 * 18: Save to closet. 22: My Closets cards. 26: a closet's members row. 36: Share's person rows.
 * 54: the inviter on a closet invite. 56: Profile, which has no ring.
 */
const PRESETS: Readonly<Record<number, { fontSize: number; ringWidth?: number; step?: number }>> = {
  18: { fontSize: 8, step: 13 },
  22: { fontSize: 9, step: 16 },
  26: { fontSize: 11, step: 18 },
  36: { fontSize: 15 },
  54: { fontSize: 17, ringWidth: 3 },
  56: { fontSize: 18 },
};

const RING_DP = 1.5;
/** Other sizes: the initial at about 0.42 of the circle and faces about 0.7 of a circle apart. */
const FONT_RATIO = 0.42;
const STEP_RATIO = 0.7;

// Screen readers skip a face that carries no label: the name is always written beside it.
const HIDDEN = { accessibilityElementsHidden: true, importantForAccessibility: 'no-hide-descendants' } as const;

export interface AvatarProps {
  /** The person's first name. The circle shows its initial. */
  name: string;
  /** The circle's diameter. */
  size: number;
  /**
   * The inner ring, drawn in the colour of what the avatar sits on so overlapping faces stay apart:
   * `background` on a screen, `card` on a sheet, `surface` on the members row. Without it there is no ring.
   */
  ringColor?: ColorToken;
  /** 1.5, or 3 at size 54. */
  ringWidth?: number;
  /** The initial's size: the design's for the sizes above, about 0.42 of the circle otherwise. */
  fontSize?: number;
  /** Makes the face an image with this name for screen readers. Without it they skip the face. */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * A person's face: a navy circle with their initial in white (kit: MEMBERS ROW, S-22, S-27); in dark an
 * amber circle with an ink initial.
 */
export function Avatar({ name, size, ringColor, ringWidth, fontSize, accessibilityLabel, style }: AvatarProps) {
  const styles = useStyles();
  const c = useColors();
  const preset = PRESETS[size];
  const letterSize = fontSize ?? preset?.fontSize ?? Math.round(size * FONT_RATIO);
  const a11y = accessibilityLabel
    ? { accessible: true, accessibilityRole: 'image' as const, accessibilityLabel }
    : HIDDEN;
  return (
    <View
      {...a11y}
      style={[
        styles.circle,
        { width: size, height: size },
        ringColor ? { borderWidth: ringWidth ?? preset?.ringWidth ?? RING_DP, borderColor: c[ringColor] } : null,
        style,
      ]}
    >
      {/* The circle does not grow, so neither does its letter. */}
      <Text
        variant="label"
        color="textOnBrand"
        allowFontScaling={false}
        style={[styles.letter, { fontSize: letterSize, lineHeight: Math.ceil(letterSize * 1.2) }]}
      >
        {initials(name)}
      </Text>
    </View>
  );
}

export interface AvatarStackProps {
  /** First names, drawn left to right. */
  names: readonly string[];
  /** Each circle's diameter. */
  size: number;
  /** How far each face starts after the one before: 13 at 18, 16 at 22, 18 at 26. */
  step?: number;
  /** The colour of what the row sits on, as each face's ring. */
  ringColor: ColorToken;
  ringWidth?: number;
  fontSize?: number;
  /** The most faces shown. */
  max?: number;
  /** Names the whole row for screen readers, which then skip the faces in it. Without it they skip the row. */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/** Up to three overlapping faces, as on closet cards and in a closet's members row. */
export function AvatarStack({
  names,
  size,
  step,
  ringColor,
  ringWidth,
  fontSize,
  max = 3,
  accessibilityLabel,
  style,
}: AvatarStackProps) {
  const styles = useStyles();
  const overlap = (step ?? PRESETS[size]?.step ?? Math.round(size * STEP_RATIO)) - size;
  const a11y = accessibilityLabel
    ? { accessible: true, accessibilityRole: 'image' as const, accessibilityLabel }
    : HIDDEN;
  return (
    <View {...a11y} style={[styles.row, style]}>
      {names.slice(0, max).map((name, index) => (
        <Avatar
          // The faces are a picture of the first few names; their order is their identity.
          key={index}
          name={name}
          size={size}
          ringColor={ringColor}
          ringWidth={ringWidth}
          fontSize={fontSize}
          style={index > 0 ? { marginLeft: overlap } : null}
        />
      ))}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  circle: {
    borderRadius: radii.pill,
    backgroundColor: c.avatar,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  letter: { textAlign: 'center', includeFontPadding: false },
  row: { flexDirection: 'row', alignItems: 'center' },
}));
