import { View } from 'react-native';

import { fontFamily, makeStyles, Text } from '../../../ui';

const SIZE_DP = 84;

/** An ellipse in the 84 box, as the design places it: its left, top, width and height. */
interface Ellipse {
  x: number;
  y: number;
  width: number;
  height: number;
}

const COIN_DP = { width: 59.5, height: 36.4 };
const BACK: Ellipse = { x: 12.25, y: 31.5, ...COIN_DP };
/** The top face sits 11.2 higher than the back one. */
const TOP: Ellipse = { x: 12.25, y: 20.3, ...COIN_DP };
/** The ring on the top face, centred on it. */
const RING: Ellipse = { x: 23.45, y: 27.65, width: 37.1, height: 21.7 };

/**
 * A circle as wide as the ellipse, squashed to its height. The transform scales around the circle's
 * centre, so the circle is placed with its centre on the ellipse's.
 */
function ellipse({ x, y, width, height }: Ellipse) {
  return {
    position: 'absolute' as const,
    left: x,
    top: y + height / 2 - width / 2,
    width,
    height: width,
    borderRadius: width / 2,
    transform: [{ scaleY: height / width }],
  };
}

/**
 * The 'mystery coin' of the Mystery coins sheet (S-15): two stacked gold ellipses, a thin ring on the
 * top one and a '?' in it, drawn with Views in an 84 box. The design's art is a vector; drawing it here
 * needs no SVG dependency and keeps every colour a token for the dark palette. It is decoration, so
 * screen readers skip it.
 */
export function MysteryCoin() {
  const styles = useStyles();
  return (
    <View
      style={styles.root}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="mystery-coin"
    >
      <View style={styles.back} />
      <View style={styles.top} />
      <View style={styles.ring} />
      <View style={styles.mark}>
        <Text variant="cardTitle" color="coinMark" allowFontScaling={false} style={styles.question}>
          ?
        </Text>
      </View>
    </View>
  );
}

// Positions from the design's 84 box. The ring's 0.9 outline is squashed with it, so its top and
// bottom are a little thinner than its sides. The '?' is 18 bold, about the 13 high glyph the design
// draws, and keeps its size whatever the font scale, since it is part of the drawing. The drawing is the
// same in both themes (S-15 dark).
const useStyles = makeStyles((c) => ({
  root: { width: SIZE_DP, height: SIZE_DP },
  back: { ...ellipse(BACK), backgroundColor: c.coin },
  top: { ...ellipse(TOP), backgroundColor: c.coinText },
  ring: { ...ellipse(RING), borderWidth: 0.9, borderColor: c.coin },
  mark: {
    position: 'absolute',
    left: RING.x,
    top: RING.y,
    width: RING.width,
    height: RING.height,
    alignItems: 'center',
    justifyContent: 'center',
  },
  question: { fontFamily: fontFamily.bold, textAlign: 'center' },
}));
