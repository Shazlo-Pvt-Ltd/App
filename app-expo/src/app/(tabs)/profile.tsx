import { useRouter } from 'expo-router';

import { ProfileScreen } from '../../features/account';

export default function ProfileRoute() {
  const router = useRouter();
  return <ProfileScreen onSignIn={() => router.push('/sign-in')} />;
}
