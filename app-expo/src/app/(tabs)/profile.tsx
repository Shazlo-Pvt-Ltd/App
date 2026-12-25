import { useRouter } from 'expo-router';

import { useJoinSheet } from '../../application/JoinSheet';
import { ProfileScreen } from '../../features/account';
import { useRetrySession } from '../../session/SessionProvider';

export default function ProfileRoute() {
  const router = useRouter();
  const joinSheet = useJoinSheet();
  const retrySession = useRetrySession();
  return (
    <ProfileScreen
      onSignIn={() => router.push('/sign-in')}
      onJoin={joinSheet.open}
      onOrders={() => router.push('/orders')}
      onAddresses={() => router.push('/addresses')}
      onFeedback={() => router.push('/feedback')}
      onAbout={() => router.push('/about')}
      onHelp={() => router.push('/help')}
      onDeleteAccount={() => router.push('/settings/delete-account')}
      // S-40's flow: Sign out lands on Welcome (S-01), with the fresh guest already booted. A page
      // opened over the tabs meanwhile (from another tab, or a link) is dropped first: replace alone
      // would swap out that page and leave the tabs under Welcome, so Start would stack a second tab bar.
      onSignedOut={() => {
        if (router.canDismiss()) router.dismissAll();
        router.replace('/welcome');
      }}
      onRetrySession={retrySession}
    />
  );
}
