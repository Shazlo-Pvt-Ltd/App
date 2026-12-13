import { useFinishOnboarding } from '../../application/onboarding';
import { HowItWorksScreen } from '../../features/account';

export default function HowItWorksRoute() {
  const { startSwiping } = useFinishOnboarding();
  return <HowItWorksScreen onDone={startSwiping} />;
}
