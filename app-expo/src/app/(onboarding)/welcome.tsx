import { useRouter } from 'expo-router';

import { useFinishOnboarding } from '../../application/onboarding';
import { WelcomeScreen } from '../../features/account';

export default function WelcomeRoute() {
  const router = useRouter();
  const { signIn } = useFinishOnboarding();
  return <WelcomeScreen onStart={() => router.push('/how-it-works')} onSignIn={signIn} />;
}
