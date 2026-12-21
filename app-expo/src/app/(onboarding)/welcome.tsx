import { useFinishOnboarding } from '../../application/onboarding';
import { StatusBarOverride } from '../../application/ThemedNavigation';
import { WelcomeScreen } from '../../features/account';

/** S-01 is black in both themes, so its status bar is light in both (dark.md, Risks). */
export default function WelcomeRoute() {
  const { start, signIn } = useFinishOnboarding();
  return (
    <>
      <StatusBarOverride style="light" />
      <WelcomeScreen onStart={start} onSignIn={signIn} />
    </>
  );
}
