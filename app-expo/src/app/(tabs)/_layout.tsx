import { Tabs, useSegments } from 'expo-router';
import { PlatformPressable } from 'expo-router/react-navigation';

import { DiscoverIcon, tabIcon, tabSlotStyle, useBadgeStyle, useTabBarStyle } from '../../application/tabBar';
import { useBagCount } from '../../features/cart';
import { useTranslation } from '../../lib/i18n';
import { useSessionState } from '../../session/SessionProvider';

/**
 * The five tabs of the design screens: Discover, Closets, Stores, Liked, Bag. Profile is not a tab:
 * it opens from the Discover header, with the tab bar still under it, as in the Profile screen. A
 * store's deck (S-39) is not a tab either: it opens from Stores, and the design shows Discover as the
 * tab in use under it.
 */
export default function TabsLayout() {
  const { t } = useTranslation();
  const tabBarStyle = useTabBarStyle();
  const badgeStyle = useBadgeStyle();
  // The bag badge: how many pieces are in the bag; a guest has no bag.
  const bagCount = useBagCount(useSessionState().status === 'customer');
  const segments = useSegments();
  const inStoreDeck = segments[segments.length - 1] === 'store';
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBarStyle,
        // The icon centred in its slot, 17 from the bar's top.
        tabBarItemStyle: tabSlotStyle,
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: t('tabs.discover'),
          tabBarIcon: ({ focused }) => <DiscoverIcon focused={focused || inStoreDeck} />,
          // The navigator's own button, told it is the selected tab in a store's deck too: the focused
          // route there is the hidden `store`, so otherwise a screen reader would hear no tab selected
          // under the navy Discover tile.
          tabBarButton: (props) => (
            <PlatformPressable {...props} aria-selected={Boolean(props['aria-selected']) || inStoreDeck} />
          ),
        }}
      />
      <Tabs.Screen
        name="closets"
        options={{ title: t('tabs.closets'), tabBarIcon: tabIcon('bookmark-outline', 'bookmark') }}
      />
      <Tabs.Screen
        name="stores"
        options={{ title: t('tabs.stores'), tabBarIcon: tabIcon('search-outline', 'search-outline') }}
      />
      <Tabs.Screen name="liked" options={{ title: t('tabs.liked'), tabBarIcon: tabIcon('heart-outline', 'heart') }} />
      <Tabs.Screen
        name="cart"
        options={{
          title: t('tabs.bag'),
          tabBarIcon: tabIcon('bag-outline', 'bag'),
          tabBarBadge: bagCount ? bagCount : undefined,
          tabBarBadgeStyle: badgeStyle,
          tabBarAccessibilityLabel: bagCount ? t('bag.tab', { count: bagCount }) : t('tabs.bag'),
        }}
      />
      {/* Not a tab: reached from the Discover header. Only its button is hidden: `href: null` would
          also stop /profile from opening. */}
      <Tabs.Screen
        name="profile"
        options={{ title: t('tabs.profile'), tabBarButton: () => null, tabBarItemStyle: { display: 'none' } }}
      />
      {/* Not a tab: a store's deck, opened from Stores. Hidden the same way as Profile. */}
      <Tabs.Screen
        name="store"
        options={{ title: t('tabs.discover'), tabBarButton: () => null, tabBarItemStyle: { display: 'none' } }}
      />
    </Tabs>
  );
}
