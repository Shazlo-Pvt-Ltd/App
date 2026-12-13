import { useRouter } from 'expo-router';

import { AboutScreen } from '../features/account';

export default function AboutRoute() {
  const router = useRouter();
  return <AboutScreen onBack={() => (router.canGoBack() ? router.back() : router.replace('/profile'))} />;
}
