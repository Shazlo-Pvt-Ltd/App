import { Image } from 'expo-image';
import { Pressable, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { fontFamily, makeStyles, MIN_TOUCH_TARGET_DP, Text } from '../../../ui';

export interface CoinsPillProps {
  /** The person's coins. Core has no balance yet, so the route passes 0. */
  count: number;
  /** Opens the Mystery coins sheet (S-15). Without it the pill only shows the count. */
  onPress?: () => void;
}

const COIN = require('../../../../assets/design/coin.png') as number;
const HEIGHT_DP = 32;
const BORDER_DP = 1;
/** The pill is 32 high; this makes its touch area 48. It has no room to grow sideways. */
const PILL_SLOP = { top: (MIN_TOUCH_TARGET_DP - HEIGHT_DP) / 2, bottom: (MIN_TOUCH_TARGET_DP - HEIGHT_DP) / 2 };

/**
 * The Mystery coins pill of the Discover top bar (change 1, S-10). Given `onPress`, it is a button
 * that opens the Mystery coins sheet (S-15); without it, it only says the count. The route renders it
 * only while the build's mysteryCoins flag is on.
 */
export function CoinsPill({ count, onPress }: CoinsPillProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const label = t('discover.coins', { count });
  const content = (
    <>
      <Image source={COIN} contentFit="contain" style={styles.coin} />
      <Text variant="strong" color="coinText" numberOfLines={1} style={styles.count}>
        {count}
      </Text>
    </>
  );

  if (!onPress) {
    return (
      <View style={styles.pill} accessible accessibilityLabel={label} testID="coins-pill">
        {content}
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={t('coins.openHint')}
      onPress={onPress}
      hitSlop={PILL_SLOP}
      style={({ pressed }) => [styles.pill, pressed && styles.pressed]}
      testID="coins-pill"
    >
      {content}
    </Pressable>
  );
}

// As in the design: 32 high and at least 63 wide, 16 corners; the coins 32x24 at (3,4), the count at
// x41, 11 from the right. The 1dp border (it only shows in dark) is drawn inside, so the padding gives
// it back. The pill grows with the digits and never wraps.
const useStyles = makeStyles((c) => ({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    minHeight: HEIGHT_DP,
    minWidth: 63,
    borderRadius: HEIGHT_DP / 2,
    borderWidth: BORDER_DP,
    borderColor: c.bannerBorder,
    backgroundColor: c.banner,
    paddingLeft: 3 - BORDER_DP,
    paddingRight: 11 - BORDER_DP,
    gap: 6,
  },
  pressed: { opacity: 0.6 },
  coin: { width: 32, height: 24 },
  count: { fontFamily: fontFamily.bold, lineHeight: 18 },
}));
