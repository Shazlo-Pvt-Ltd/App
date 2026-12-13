import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { isOnboardingDone } from '../../application/onboarding';
import { DeckScreen } from '../../features/feed';

/**
 * Discover. On a device that has not seen onboarding yet, it opens Welcome instead. Only when
 * Discover itself is in front: a link straight to another screen still opens that screen.
 */
export default function DiscoverRoute() {
  const router = useRouter();
  const done = isOnboardingDone();
  useFocusEffect(
    useCallback(() => {
      if (!isOnboardingDone()) router.replace('/welcome');
    }, [router]),
  );
  return done ? <DeckScreen onProfile={() => router.push('/profile')} onJoin={() => router.push('/sign-up')} /> : null;
}
