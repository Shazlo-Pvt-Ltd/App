import { useRouter } from 'expo-router';

import { ProfileScreen } from '../../features/account';

export default function ProfileRoute() {
  const router = useRouter();
  return (
    <ProfileScreen
      onSignIn={() => router.push('/sign-in')}
      onJoin={() => router.push('/sign-up')}
      onOrders={() => router.push('/orders')}
      onAddresses={() => router.push('/addresses')}
      onAbout={() => router.push('/about')}
      onHelp={() => router.push('/help')}
      onDeleteAccount={() => router.push('/settings/delete-account')}
    />
  );
}
