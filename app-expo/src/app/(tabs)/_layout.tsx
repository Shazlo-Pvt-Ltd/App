import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Image, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBagCount } from '../../features/cart';
import { useTranslation } from '../../lib/i18n';
import { useSessionState } from '../../session/SessionProvider';
import { colors, fontFamily } from '../../ui';

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The design's Discover tab is the Shazlo "S" tile: navy when selected, black otherwise. */
const DISCOVER_ACTIVE = require('../../../assets/design/tab-discover-active.png') as number;
const DISCOVER = require('../../../assets/design/tab-discover.png') as number;

// The tab bar as in the design screens: 74 high, padded 0 10 14, white, a 1dp top border, icons only.
const TAB_BAR_HEIGHT = 74;
const TAB_BAR_BOTTOM_PADDING = 14;
const ICON_DP = 26;
const DISCOVER_TILE_DP = 30;

function tabIcon(outline: IconName, filled: IconName) {
  return function TabIcon({ focused }: { focused: boolean }) {
    return <Ionicons name={focused ? filled : outline} color={colors.textPrimary} size={ICON_DP} />;
  };
}

function DiscoverIcon({ focused }: { focused: boolean }) {
  return <Image source={focused ? DISCOVER_ACTIVE : DISCOVER} style={styles.discoverTile} />;
}

/**
 * The five tabs of the design screens: Discover, Closets, Stores, Liked, Bag. Profile is not a tab:
 * it opens from the Discover header, with the tab bar still under it, as in the Profile screen.
 */
export default function TabsLayout() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  // The bag badge: how many pieces are in the bag; a guest has no bag.
  const bagCount = useBagCount(useSessionState().status === 'customer');
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBarStyle: {
          height: TAB_BAR_HEIGHT + insets.bottom,
          paddingBottom: TAB_BAR_BOTTOM_PADDING + insets.bottom,
          paddingHorizontal: 10,
          backgroundColor: colors.background,
          borderTopWidth: 1,
          borderTopColor: colors.tabBorder,
        },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.discover'), tabBarIcon: DiscoverIcon }} />
      <Tabs.Screen
        name="closets"
        options={{ title: t('tabs.closets'), tabBarIcon: tabIcon('bookmark-outline', 'bookmark') }}
      />
      <Tabs.Screen
        name="stores"
        options={{ title: t('tabs.stores'), tabBarIcon: tabIcon('search-outline', 'search') }}
      />
      <Tabs.Screen name="liked" options={{ title: t('tabs.liked'), tabBarIcon: tabIcon('heart-outline', 'heart') }} />
      <Tabs.Screen
        name="cart"
        options={{
          title: t('tabs.bag'),
          tabBarIcon: tabIcon('bag-outline', 'bag'),
          tabBarBadge: bagCount ? bagCount : undefined,
          tabBarBadgeStyle: styles.badge,
          tabBarAccessibilityLabel: bagCount ? t('bag.tab', { count: bagCount }) : t('tabs.bag'),
        }}
      />
      {/* Not a tab: reached from the Discover header. Only its button is hidden: `href: null` would
          also stop /profile from opening. */}
      <Tabs.Screen
        name="profile"
        options={{ title: t('tabs.profile'), tabBarButton: () => null, tabBarItemStyle: { display: 'none' } }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  discoverTile: { width: DISCOVER_TILE_DP, height: DISCOVER_TILE_DP, borderRadius: 5 },
  // The design's badge: amber, the count in navy 10/600, 18 high, ringed in white.
  badge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.background,
    backgroundColor: colors.accent,
    color: colors.brand,
    fontFamily: fontFamily.semibold,
    fontSize: 10,
    lineHeight: 15,
  },
});
