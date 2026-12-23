import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { MIN_TOUCH_TARGET_DP } from '../tokens';
import { Icon } from './Icon';

export interface StarRatingProps {
  /** How many stars are lit, 0 to 5; 0 is no rating yet. */
  value: number;
  /** Called with a star's number when a star other than the current rating is pressed. */
  onChange: (value: number) => void;
  /** What a screen reader calls the row, for example "How is Shazlo so far?". */
  accessibilityLabel: string;
  /** What a screen reader calls each star, for example "4 stars". */
  starLabel: (stars: number) => string;
  style?: StyleProp<ViewStyle>;
}

const STARS = [1, 2, 3, 4, 5] as const;
const STAR_DP = 26;
const BOX_DP = 46;
/** Boxes 10 apart, so the stars sit 56 apart. */
const GAP_DP = 10;
/**
 * The 46 box keeps the 48 touch target, still short of its neighbour. The slop reaches 1 past the
 * row, and a finger there still lands: React Native counts a child's hitSlop in its parent's
 * overflow inset (YogaLayoutableShadowNode getContentBounds), which Android and iOS hit-test
 * against, as long as the row does not clip (overflow stays visible).
 */
const BOX_SLOP_DP = (MIN_TOUCH_TARGET_DP - BOX_DP) / 2;
const BOX_SLOP = { top: BOX_SLOP_DP, bottom: BOX_SLOP_DP, left: BOX_SLOP_DP, right: BOX_SLOP_DP };

/**
 * The design's rating row (S-41): five filled 26 stars in 46 boxes, 56 apart. Stars up to the
 * rating are amber, the rest light grey in the same filled shape. A screen reader hears a group of
 * five radio buttons. Pressing the current rating keeps it: a rating is never cleared.
 */
export function StarRating({ value, onChange, accessibilityLabel, starLabel, style }: StarRatingProps) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={[styles.row, style]}>
      {STARS.map((stars) => (
        <Pressable
          key={stars}
          accessibilityRole="radio"
          accessibilityLabel={starLabel(stars)}
          accessibilityState={{ checked: stars === value }}
          onPress={() => {
            if (stars !== value) onChange(stars);
          }}
          hitSlop={BOX_SLOP}
          style={styles.box}
        >
          <Icon name="star" filled size={STAR_DP} color={stars <= value ? 'accent' : 'chipBorder'} />
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: GAP_DP, alignSelf: 'flex-start' },
  box: { width: BOX_DP, height: BOX_DP, alignItems: 'center', justifyContent: 'center' },
});
