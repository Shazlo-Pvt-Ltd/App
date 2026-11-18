import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';

import { useTranslation } from '../../lib/i18n';
import { colors, fontFamily } from '../../ui';

type IconName = ComponentProps<typeof Ionicons>['name'];

function tabIcon(name: IconName) {
  // Colour comes from tokens via `focused`, the same pair the labels use.
  return function TabIcon({ focused, size }: { focused: boolean; size: number }) {
    return <Ionicons name={name} color={focused ? colors.brand : colors.textSecondary} size={size} />;
  };
}

/** The four MVP tabs (architecture section 2). */
export default function TabsLayout() {
  const { t } = useTranslation();
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.brand,
        tabBarInactiveTintColor: colors.textSecondary,
        tabBarLabelStyle: { fontFamily: fontFamily.medium },
      }}
    >
      <Tabs.Screen name="index" options={{ title: t('tabs.discover'), tabBarIcon: tabIcon('albums-outline') }} />
      <Tabs.Screen name="liked" options={{ title: t('tabs.liked'), tabBarIcon: tabIcon('heart-outline') }} />
      <Tabs.Screen name="cart" options={{ title: t('tabs.bag'), tabBarIcon: tabIcon('bag-outline') }} />
      <Tabs.Screen name="profile" options={{ title: t('tabs.profile'), tabBarIcon: tabIcon('person-outline') }} />
    </Tabs>
  );
}
