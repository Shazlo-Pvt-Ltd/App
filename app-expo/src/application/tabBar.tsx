/**
 * The tab bar's look, kept out of the route file so it can be tested: the bar, the icons and the bag
 * badge, in the active scheme.
 */
import { Image, StyleSheet, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { fontFamily, Icon, makeStyles, radii, useColors, useScheme, type ColorScheme, type IconName } from '../ui';

/**
 * The design's Discover tab is the Shazlo "S" tile. Light: navy with a gold S when selected, black with a
 * white S otherwise. Dark: a #241D19 tile in both states, the S amber when selected and paper otherwise.
 * The dark PNGs were drawn from the light idle tile's S (decision D6), as the Penpot export was not
 * reachable; a colour token cannot change a baked image.
 */
const DISCOVER_TILES: Record<ColorScheme, { active: number; idle: number }> = {
  light: {
    active: require('../../assets/design/tab-discover-active.png') as number,
    idle: require('../../assets/design/tab-discover.png') as number,
  },
  dark: {
    active: require('../../assets/design/tab-discover-active-dark.png') as number,
    idle: require('../../assets/design/tab-discover-dark.png') as number,
  },
};

// The tab bar as in the kit: 72 high, a 1dp top line, icons only. Five 48-high slots 6 from the top,
// 74 apart on a 390 screen (10 in from each side), with 18 under them. That 18 is where the design's
// home indicator sits, so a phone's own bottom inset takes its place rather than being added to it.
const TAB_BAR_HEIGHT = 72;
const TAB_BAR_TOP_PADDING = 6;
const TAB_BAR_BOTTOM_PADDING = 18;
const TAB_BAR_SIDE_PADDING = 10;
const ICON_DP = 26;
const DISCOVER_TILE_DP = 30;

/** The bar itself (white in light, #17120E in dark), taller only when the phone's bottom inset is over 18. */
export function useTabBarStyle(): ViewStyle {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const bottom = Math.max(TAB_BAR_BOTTOM_PADDING, insets.bottom);
  return {
    height: TAB_BAR_HEIGHT - TAB_BAR_BOTTOM_PADDING + bottom,
    paddingTop: TAB_BAR_TOP_PADDING,
    paddingBottom: bottom,
    paddingHorizontal: TAB_BAR_SIDE_PADDING,
    backgroundColor: c.tabBar,
    borderTopWidth: 1,
    borderTopColor: c.tabBorder,
    // The design has the line and no shadow above it.
    elevation: 0,
  };
}

/**
 * The kit's icon in ink (paper in dark), and when selected the filled one in navy (amber in dark).
 * Stores' filled one is the same outline drawn heavier, as the design draws it.
 */
export function tabIcon(name: IconName) {
  return function TabIcon({ focused }: { focused: boolean }) {
    return <Icon name={name} filled={focused} size={ICON_DP} color={focused ? 'tabIconActive' : 'tabIcon'} />;
  };
}

export function DiscoverIcon({ focused }: { focused: boolean }) {
  const scheme = useScheme();
  return <Image source={DISCOVER_TILES[scheme][focused ? 'active' : 'idle']} style={styles.discoverTile} />;
}

/** The icon centred in its slot, 17 from the bar's top. */
export const tabSlotStyle: ViewStyle = { justifyContent: 'center' };

/**
 * The design's badge: amber, the count in navy 10/600 (navy in dark too), 18 high, ringed in the bar's
 * colour. Its top-left corner sits 17 right of and 7 above the icon's. The navigator draws the 26 icon
 * in the middle of a 31x28 box and pins the badge to that box's top right, hence -6 and -6.5.
 */
const useBadgeStyles = makeStyles((c) => ({
  badge: {
    top: -6,
    end: -6.5,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: c.tabBar,
    backgroundColor: c.accent,
    color: c.badgeText,
    fontFamily: fontFamily.semibold,
    fontSize: 10,
    lineHeight: 15,
  },
}));

/** The bag badge's style in the active scheme. */
export function useBadgeStyle() {
  return useBadgeStyles().badge;
}

const styles = StyleSheet.create({
  discoverTile: { width: DISCOVER_TILE_DP, height: DISCOVER_TILE_DP, borderRadius: 5 },
});
