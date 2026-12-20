import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createAppServices, runStartupTasks } from '../application/bootstrap';
import { CheckoutProvider } from '../features/checkout';
import { SwipeQueueProvider } from '../features/feed';
import { initI18n } from '../lib/i18n';
import { SessionProvider } from '../session/SessionProvider';

initI18n();

/**
 * A deep link straight into a modal (for example sign-in) still gets the tabs underneath,
 * so the modal has something to close back to.
 */
export const unstable_settings = { anchor: '(tabs)' };

/**
 * Root navigator. Services are built once by the composition root (ADR 0001). The session
 * provider supplies the session state and the Apollo client for the identity signed in now.
 */
export default function RootLayout() {
  const [services] = useState(createAppServices);

  useEffect(() => {
    void runStartupTasks(services);
    void services.lifecycle.start();
  }, [services]);

  return (
    <SessionProvider lifecycle={services.lifecycle} actions={services.actions} signUp={services.signUp}>
      <SwipeQueueProvider queue={services.swipeQueue}>
        <CheckoutProvider hub={services.checkout}>
          {/* The swipe deck's gestures (section 12) need one root view above every screen. */}
          <GestureHandlerRootView style={styles.root}>
            <SafeAreaProvider>
              <Stack screenOptions={{ headerShown: false }}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="(onboarding)" />
                <Stack.Screen name="(auth)" options={{ presentation: 'modal' }} />
                <Stack.Screen name="product/[id]" />
                <Stack.Screen name="liked/[id]" />
                <Stack.Screen name="bag/[lineId]" />
                <Stack.Screen name="checkout" />
                <Stack.Screen name="orders/index" />
                <Stack.Screen name="orders/[id]" />
                <Stack.Screen name="closets/[id]" />
                <Stack.Screen name="closets/[id]/piece/[productId]" />
                <Stack.Screen name="closets/[id]/share" />
                <Stack.Screen name="filters" />
                <Stack.Screen name="c/[token]" />
                <Stack.Screen name="p/[slug]" />
                <Stack.Screen name="addresses/index" />
                <Stack.Screen name="addresses/edit" />
                <Stack.Screen name="settings/delete-account" />
                <Stack.Screen name="about" />
                <Stack.Screen name="help" />
                <Stack.Screen name="diagnostics" />
              </Stack>
            </SafeAreaProvider>
          </GestureHandlerRootView>
        </CheckoutProvider>
      </SwipeQueueProvider>
    </SessionProvider>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
