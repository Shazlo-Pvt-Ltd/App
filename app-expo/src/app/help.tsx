import { useRouter } from 'expo-router';

import { HelpScreen } from '../features/account';

export default function HelpRoute() {
  const router = useRouter();
  return (
    <HelpScreen
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/profile'))}
      onOrders={() => router.push('/orders')}
      // Back down to the tabs, on Closets: pushing '/closets' would stack a second tab bar over Help.
      onClosets={() => router.dismissTo('/closets')}
    />
  );
}
