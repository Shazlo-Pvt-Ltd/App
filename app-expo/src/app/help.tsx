import { useRouter } from 'expo-router';

import { HelpScreen } from '../features/account';

export default function HelpRoute() {
  const router = useRouter();
  return (
    <HelpScreen
      onBack={() => (router.canGoBack() ? router.back() : router.replace('/profile'))}
      onOrders={() => router.push('/orders')}
      onClosets={() => router.navigate('/closets')}
    />
  );
}
