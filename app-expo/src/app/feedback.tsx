import { useRouter } from 'expo-router';

import { FeedbackScreen } from '../features/account';

/** Give your feedback (S-41), open to guests and customers. Sending and Back both return to Profile. */
export default function FeedbackRoute() {
  const router = useRouter();
  // Down to Profile in the tabs, also when the page was opened from a link: the root layout keeps
  // the tabs under every page, but on Discover, so back() alone would land there. dismissTo, never
  // replace with a tab's path from a root-stack page, which would stack a second tab bar.
  const back = () => router.dismissTo('/profile');
  return <FeedbackScreen onBack={back} onSent={back} />;
}
