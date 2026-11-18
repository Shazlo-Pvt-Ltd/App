import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { initI18n } from '../lib/i18n';

initI18n();

/**
 * Root navigator. The Apollo client, session provider and Sentry are added by
 * `application/bootstrap.ts` once React Native Firebase is in (P0, needs the dev Firebase
 * project, decision U7).
 */
export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="(onboarding)" />
        <Stack.Screen name="(auth)" options={{ presentation: 'modal' }} />
        <Stack.Screen name="product/[id]" />
        <Stack.Screen name="checkout" />
        <Stack.Screen name="orders/index" />
        <Stack.Screen name="orders/[id]" />
        <Stack.Screen name="addresses/index" />
        <Stack.Screen name="addresses/edit" />
        <Stack.Screen name="settings/delete-account" />
      </Stack>
    </SafeAreaProvider>
  );
}
