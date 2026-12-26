import { Image, Pressable, useWindowDimensions, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Icon, makeStyles, Text } from '../../../ui';
import type { FeedCollection } from '../domain/filters';
import { CoinsPill } from './CoinsPill';

export interface DiscoverHeaderProps {
  /** 'ALL' leaves both tabs unselected. */
  collection: FeedCollection;
  onCollection: (collection: 'WOMEN' | 'MEN') => void;
  onProfile: () => void;
  /** The build's mysteryCoins flag: the coins pill shows only while it is on. */
  coinsEnabled: boolean;
  coinCount: number;
  /** Opens the Mystery coins sheet (S-15). Without it the pill only shows the count. */
  onCoins?: () => void;
  /** A store's name (S-39): it takes the logo's place, in capitals. Without it the Shazlo logo shows. */
  title?: string;
}

const LOGO = require('../../../../assets/design/logo.png') as number;
const LOGO_ASPECT = 308 / 89; // the image's own width and height
const LOGO_HEIGHT_DP = 30;
const LOGO_TOP_DP = 19;
/** The logo on a phone narrower than the design, so the coins pill still fits. */
const LOGO_HEIGHT_COMPACT_DP = 26;
/** The design's frame width; below it the logo and the gap after it shrink. */
const DESIGN_WIDTH_DP = 390;
/** From the logo to the WOMEN tab: 8.2 in the design, 4 on a narrower phone. */
const SWITCH_GAP_DP = 8.2;
const SWITCH_GAP_COMPACT_DP = 4;
/** A store's name ends 8 before the WOMEN tab, which stays where it is with the logo. */
const TITLE_GAP_DP = 8;
const TITLE_TOP_DP = 18;
/** The longest name the logo's slot holds on one line at the design's 28, "ZARA" or "MANGO". */
const TITLE_ONE_LINE_CHARS = 5;
/** Two lines of 16 keep the logo's centre, y34. */
const TITLE_LONG_TOP_DP = 18;
const PROFILE_ICON_DP = 28;
/** The profile box is 40 in the design; this makes its touch area 44. */
const PROFILE_SLOP = { top: 2, bottom: 2, left: 2, right: 2 };
/** The tabs are 36 high in the design; this makes their touch area 44. */
const TAB_SLOP = { top: 4, bottom: 4 };
/** The bar's content ends at y54. */
const BAR_DP = 54;
/**
 * How far the touch areas reach below the bar: the coins pill's ends 5 under it (19 + 32 + 8), and
 * no slop in the bar is more than 8, so the bar's box takes 8.
 */
const TOUCH_BELOW_DP = 8;

const COLLECTIONS = [
  { value: 'WOMEN', label: 'discover.woman' },
  { value: 'MEN', label: 'discover.man' },
] as const;

/**
 * The Discover top bar (S-10, S-11, and S-39 with a store's name for the logo): the logo, the
 * WOMEN / MEN switch, the Mystery coins pill when the build has it, and the profile icon. Guests get
 * the same bar; there is no JOIN NOW (the Join Shazlo sheet opens when a guest swipe needs an
 * account). With All picked in Filters, neither tab is selected.
 */
export function DiscoverHeader({
  collection,
  onCollection,
  onProfile,
  coinsEnabled,
  coinCount,
  onCoins,
  title,
}: DiscoverHeaderProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const { width } = useWindowDimensions();
  // With the pill, the design's bar is exactly 390 wide; a narrower phone shrinks the logo and the
  // gap after it before anything is cut. The pill and the profile icon never shrink.
  const compact = coinsEnabled && width < DESIGN_WIDTH_DP;
  const logoHeight = compact ? LOGO_HEIGHT_COMPACT_DP : LOGO_HEIGHT_DP;
  const logoWidth = logoHeight * LOGO_ASPECT;
  const switchGap = compact ? SWITCH_GAP_COMPACT_DP : SWITCH_GAP_DP;
  const longTitle = title !== undefined && title.length > TITLE_ONE_LINE_CHARS;
  return (
    // The bar's own box takes no touch, so one under its content that misses every touch area in it
    // still reaches the filters row.
    <View style={styles.header} pointerEvents="box-none" testID="discover-header">
      <View style={styles.left}>
        {title ? (
          // The logo's slot, so the tabs do not move: a long name takes two smaller lines, then ends in
          // an ellipsis. Shrinking one line to fit left it unreadable on Android.
          <Text
            variant={longTitle ? 'storeTitleLong' : 'storeTitle'}
            color="textOnWash"
            accessibilityRole="header"
            accessibilityLabel={title}
            numberOfLines={longTitle ? 2 : 1}
            style={[longTitle ? styles.longTitle : styles.title, { width: logoWidth + switchGap - TITLE_GAP_DP }]}
          >
            {title.toLocaleUpperCase('en-IN')}
          </Text>
        ) : (
          <Image
            source={LOGO}
            accessibilityLabel="Shazlo"
            style={{
              height: logoHeight,
              width: logoWidth,
              // The logo keeps its centre (y34) when it shrinks.
              marginTop: LOGO_TOP_DP + (LOGO_HEIGHT_DP - logoHeight) / 2,
            }}
            resizeMode="contain"
          />
        )}
        <View
          accessibilityRole="tablist"
          accessibilityLabel={t('discover.collection')}
          style={[styles.switch, { marginLeft: title ? TITLE_GAP_DP : switchGap }]}
        >
          {COLLECTIONS.map((option) => {
            const selected = collection === option.value;
            return (
              <Pressable
                key={option.value}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => onCollection(option.value)}
                hitSlop={TAB_SLOP}
                style={styles.tab}
              >
                <Text
                  variant="overline"
                  color="textOnWash"
                  numberOfLines={1}
                  style={[styles.tabLabel, selected ? styles.selected : styles.unselected]}
                >
                  {t(option.label)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      <View style={styles.right}>
        {coinsEnabled ? (
          <View style={styles.coins}>
            <CoinsPill count={coinCount} onPress={onCoins} />
          </View>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('discover.profile')}
          onPress={onProfile}
          hitSlop={PROFILE_SLOP}
          style={styles.profile}
        >
          <Icon name="profile" size={PROFILE_ICON_DP} color="textPrimary" />
        </Pressable>
      </View>
    </View>
  );
}

// Positions as in the design (390 wide, y under the safe area): the logo 103.8x30 at (16,19), or a
// store's name 28/800 at (16,18) in the same slot (a longer one 13/800 on two lines from y18); the
// WOMEN tab 70x36 at (128,16) and MEN 46x36 at (202,16), each label 4 in from its tab's left and 10
// down, with the 2dp underline 2 below the text; the coins pill at (267,19), 6 before the 40x40 profile
// box at (336,14), which ends 14 from the right edge. The bar's content ends at y54. The touch areas of
// the tabs, the pill and the profile box reach a little below that, over the top of the filters row's,
// so the bar is drawn above the row. Android takes no touch outside a view's parent, so the bar's box
// reaches 8 below its content, as far as any of those touch areas can, and its negative bottom margin
// lays the row out from y54 all the same.

const useStyles = makeStyles((c) => ({
  header: {
    height: BAR_DP + TOUCH_BELOW_DP,
    marginBottom: -TOUCH_BELOW_DP,
    paddingLeft: 16,
    paddingRight: 14,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    zIndex: 2,
  },
  left: { flexDirection: 'row', alignItems: 'flex-start', flexShrink: 1 },
  title: { marginTop: TITLE_TOP_DP },
  longTitle: { marginTop: TITLE_LONG_TOP_DP },
  switch: { flexDirection: 'row', gap: 4, marginTop: 16 },
  // The tab hugs its label: 4 before it and 6 after, so WOMEN is 70 wide and MEN 46.
  tab: { height: 36, paddingTop: 10, paddingLeft: 4, paddingRight: 6 },
  tabLabel: { paddingBottom: 2, borderBottomWidth: 2 },
  selected: { borderBottomColor: c.accent },
  unselected: { borderBottomColor: 'transparent', opacity: 0.62 },
  // The space left over goes between MEN's tab and the pill: 19 at 390 wide, never under 4.
  right: { flexDirection: 'row', alignItems: 'flex-start', flexShrink: 0, gap: 6, marginLeft: 4 },
  coins: { marginTop: 19 },
  profile: { width: 40, height: 40, marginTop: 14, alignItems: 'center', justifyContent: 'center' },
}));
