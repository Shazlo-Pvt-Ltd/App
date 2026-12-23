import { useFinishOnboarding } from '../../application/onboarding';
import { SwipeLessonScreen } from '../../features/feed';

/** The four-swipe lesson (S-02 to S-05). Finishing or skipping it opens Discover. */
export default function HowItWorksRoute() {
  const { startSwiping } = useFinishOnboarding();
  return <SwipeLessonScreen onDone={startSwiping} />;
}
