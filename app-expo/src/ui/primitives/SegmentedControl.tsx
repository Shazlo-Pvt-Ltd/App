import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';

import { makeStyles } from '../theme';
import { MIN_TOUCH_TARGET_DP, radii } from '../tokens';
import { Text } from './Text';

export interface SegmentedControlOption<T extends string> {
  value: T;
  label: string;
}

export interface SegmentedControlProps<T extends string> {
  /** The segments, left to right; each takes an equal share of the width. */
  options: readonly SegmentedControlOption<T>[];
  /** The selected option's value. */
  value: T;
  /** Called with a segment's value when a segment that is not selected is pressed. */
  onChange: (value: T) => void;
  /** What a screen reader calls the whole control, for example "Show". */
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
}

const TRACK_HEIGHT_DP = 46;
const TRACK_PADDING_DP = 4;
const SEGMENT_HEIGHT_DP = 38;
const SEGMENT_GAP_DP = 3;
/**
 * The 38 segment keeps the 48 touch target. The slop reaches 1 past the 46 track, and a finger
 * there still lands: React Native counts a child's hitSlop in its parent's overflow inset
 * (YogaLayoutableShadowNode getContentBounds), which Android and iOS hit-test against, as long as
 * the track does not clip (overflow stays visible).
 */
const SEGMENT_SLOP_DP = (MIN_TOUCH_TARGET_DP - SEGMENT_HEIGHT_DP) / 2;
const SEGMENT_SLOP = { top: SEGMENT_SLOP_DP, bottom: SEGMENT_SLOP_DP };

/**
 * The design's segmented control (S-16's Show: Women | Men | All): a grey track 46 high with 12
 * corners, holding equal segments 38 high and 3 apart. The selected segment is white with a soft
 * shadow and a 15/600 ink label; the others show only a 15/500 grey label. A screen reader hears a
 * group of radio buttons.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  accessibilityLabel,
  style,
}: SegmentedControlProps<T>) {
  const styles = useStyles();
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel} style={[styles.track, style]}>
      {options.map((option) => {
        const checked = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ checked }}
            onPress={() => {
              if (!checked) onChange(option.value);
            }}
            hitSlop={SEGMENT_SLOP}
            style={[styles.segment, checked && styles.selected]}
          >
            <Text
              variant={checked ? 'strong' : 'bodyMedium'}
              color={checked ? 'textPrimary' : 'textSecondary'}
              numberOfLines={1}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// Dark (S-16): the track #241D19, the selected segment #1A1512; the shadow stays black.
const useStyles = makeStyles((c) => ({
  track: {
    flexDirection: 'row',
    height: TRACK_HEIGHT_DP,
    padding: TRACK_PADDING_DP,
    gap: SEGMENT_GAP_DP,
    borderRadius: radii.md,
    backgroundColor: c.surface,
  },
  segment: {
    flex: 1,
    height: SEGMENT_HEIGHT_DP,
    borderRadius: radii.field,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The design's shadow is 0 1 3 black at 8%; React Native's radius is about half the blur.
  selected: {
    backgroundColor: c.card,
    shadowColor: c.shadowBlack,
    shadowOpacity: 0.08,
    shadowRadius: 1.5,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
}));
