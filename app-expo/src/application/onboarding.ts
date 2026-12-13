import { useRouter } from 'expo-router';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';

/** Device-wide, not per person: onboarding explains swiping, which is the same for everyone. */
const prefs = openPrefs();

/** True once this device has seen onboarding, or did the legacy app's tutorial (section 13). */
export function isOnboardingDone(): boolean {
  return prefs.getBoolean(PREF_KEYS.onboardingDone);
}

/** The two ways out of onboarding. Both mark it done so it never shows again on this device. */
export function useFinishOnboarding(): { startSwiping: () => void; signIn: () => void } {
  const router = useRouter();
  const finish = () => {
    prefs.setBoolean(PREF_KEYS.onboardingDone, true);
    router.replace('/');
  };
  return {
    startSwiping: finish,
    // Sign in opens over Discover, so closing it lands somewhere useful.
    signIn: () => {
      finish();
      router.push('/sign-in');
    },
  };
}
