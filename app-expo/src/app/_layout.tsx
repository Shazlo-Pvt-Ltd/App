import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createAppServices, runStartupTasks } from '../application/bootstrap';
import { JoinSheetProvider } from '../application/JoinSheet';
import { LegacyNotice } from '../application/LegacyNotice';
import { ThemedNavigation } from '../application/ThemedNavigation';
import { UpdateGate } from '../application/UpdateGate';
import { CheckoutProvider } from '../features/checkout';
import { SwipeQueueProvider } from '../features/feed';
import { PREF_KEYS } from '../infrastructure/storage/prefs';
import { initI18n } from '../lib/i18n';
import { SessionProvider } from '../session/SessionProvider';
import { AppThemeProvider } from '../ui';

initI18n();

/**
 * A deep link straight into a modal (for example sign-in) still gets the tabs underneath,
 * so the modal has something to close back to.
 */
export const unstable_settings = { anchor: '(tabs)' };

/**
 * Root navigator. Services are built once by the composition root (ADR 0001). The theme (Light, Dark
 * or System) is outermost, so every provider's UI, the Join sheet included, draws in it. The session
 * provider supplies the session state and the Apollo client for the identity signed in now. The Join
 * Shazlo sheet sits above every screen, so any guest gate can open it. ThemedNavigation gives every
 * Stack and Tabs scene the theme's background (no white flash between screens) and sets the status bar.
 * UpdateGate covers all of it when this version is older than Core allows.
 *
 * On the first launch over the old app, nothing is drawn and no session starts until its data has
 * been cleared (section 13): Discover reads the onboarding flag that the cleanup carries over. The
 * splash screen stays up meanwhile, and LegacyNotice then says what did not come across.
 */
export default function RootLayout() {
  const [services] = useState(createAppServices);
  const [firstLaunch] = useState(() => !services.prefs.getBoolean(PREF_KEYS.legacyCleanupDone));
  const [ready, setReady] = useState(!firstLaunch);

  useEffect(() => {
    if (firstLaunch) void SplashScreen.preventAutoHideAsync();
    // Never rejects; after the first launch it finds nothing to do.
    void runStartupTasks(services).then(() => {
      setReady(true);
      void services.lifecycle.start();
    });
    void services.update.check();
  }, [services, firstLaunch]);

  useEffect(() => {
    if (firstLaunch && ready) SplashScreen.hide();
  }, [firstLaunch, ready]);

  if (!ready) return null;

  return (
    <AppThemeProvider store={services.appearance}>
      <SessionProvider lifecycle={services.lifecycle} actions={services.actions} signUp={services.signUp}>
        <SwipeQueueProvider queue={services.swipeQueue}>
          <CheckoutProvider hub={services.checkout}>
            {/* The swipe deck's gestures (section 12) need one root view above every screen. */}
            <GestureHandlerRootView style={styles.root}>
              <SafeAreaProvider>
                <UpdateGate check={services.update}>
                  <JoinSheetProvider>
                    <LegacyNotice prefs={services.prefs} />
                    <ThemedNavigation>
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
                        <Stack.Screen name="orders/[id]/return" />
                        <Stack.Screen name="closets/[id]" />
                        <Stack.Screen name="closets/[id]/piece/[productId]" />
                        <Stack.Screen name="closets/[id]/share" />
                        <Stack.Screen name="c/[token]" />
                        <Stack.Screen name="p/[slug]" />
                        <Stack.Screen name="addresses/index" />
                        <Stack.Screen name="addresses/edit" />
                        {/* S-43 is a dialog over Profile, which stays drawn under its scrim with the tab bar. */}
                        <Stack.Screen
                          name="settings/delete-account"
                          options={{
                            presentation: 'transparentModal',
                            animation: 'fade',
                            contentStyle: { backgroundColor: 'transparent' },
                          }}
                        />
                        {/* S-16 is a sheet over the deck, which stays drawn under its scrim. */}
                        <Stack.Screen
                          name="filters"
                          options={{
                            presentation: 'transparentModal',
                            animation: 'fade',
                            contentStyle: { backgroundColor: 'transparent' },
                          }}
                        />
                        <Stack.Screen name="about" />
                        <Stack.Screen name="help" />
                        <Stack.Screen name="feedback" />
                        <Stack.Screen name="diagnostics" />
                      </Stack>
                    </ThemedNavigation>
                  </JoinSheetProvider>
                </UpdateGate>
              </SafeAreaProvider>
            </GestureHandlerRootView>
          </CheckoutProvider>
        </SwipeQueueProvider>
      </SessionProvider>
    </AppThemeProvider>
  );
}

const styles = StyleSheet.create({ root: { flex: 1 } });
