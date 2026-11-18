import { ApolloProvider } from '@apollo/client/react';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createAppServices, runStartupTasks } from '../application/bootstrap';
import { initI18n } from '../lib/i18n';

initI18n();

/**
 * A deep link straight into a modal (for example sign-in) still gets the tabs underneath,
 * so the modal has something to close back to.
 */
export const unstable_settings = { anchor: '(tabs)' };

/**
 * Root navigator. Services are built once by the composition root (ADR 0001). The session
 * provider joins in P1, once React Native Firebase is in (decision U7).
 */
export default function RootLayout() {
  const [services] = useState(createAppServices);

  useEffect(() => {
    void runStartupTasks(services);
  }, [services]);

  return (
    <ApolloProvider client={services.client}>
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
          <Stack.Screen name="diagnostics" />
        </Stack>
      </SafeAreaProvider>
    </ApolloProvider>
  );
}
