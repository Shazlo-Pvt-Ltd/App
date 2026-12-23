import { useRouter } from 'expo-router';

import { openPrefs, PREF_KEYS } from '../infrastructure/storage/prefs';

/** Device-wide, not per person: onboarding explains swiping, which is the same for everyone. */
const prefs = openPrefs();

/** True once this device has seen onboarding, or did the legacy app's tutorial (section 13). */
export function isOnboardingDone(): boolean {
  return prefs.getBoolean(PREF_KEYS.onboardingDone);
}

export interface FinishOnboarding {
  /**
   * Welcome's Start swiping. The swipe lesson runs once per device: a device that has done it (for
   * example after signing out) goes straight to Discover.
   */
  start: () => void;
  /** The swipe lesson was finished or skipped. It never shows again on this device. */
  startSwiping: () => void;
  /** Welcome's I have an account. */
  signIn: () => void;
}

/** The ways out of onboarding. Each marks it done, so Welcome does not show again on its own. */
export function useFinishOnboarding(): FinishOnboarding {
  const router = useRouter();
  const finish = () => {
    prefs.setBoolean(PREF_KEYS.onboardingDone, true);
    router.replace('/');
  };
  return {
    start: () => {
      if (prefs.getBoolean(PREF_KEYS.swipeLessonDone)) finish();
      else router.push('/how-it-works');
    },
    startSwiping: () => {
      prefs.setBoolean(PREF_KEYS.swipeLessonDone, true);
      finish();
    },
    // Sign in opens over Discover, so closing it lands somewhere useful.
    signIn: () => {
      finish();
      router.push('/sign-in');
    },
  };
}
