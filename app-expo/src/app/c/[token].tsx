import { useLocalSearchParams, useRouter } from 'expo-router';

import { useJoinSheet } from '../../application/JoinSheet';
import { ClosetJoinScreen } from '../../features/closets';
import { useRetrySession, useSessionState } from '../../session/SessionProvider';

/**
 * A closet invite link, `www.shazlo.store/c/<token>`, opened in the app (App Links). Anyone sees
 * the invite; a guest's Join opens the Join Shazlo sheet over it, and once signed in joins here.
 * Close and Not now go to My Closets (S-22) for a customer. A guest would only meet the closets'
 * join gate there, so a guest goes to Discover. Either way back down to the tabs already under the
 * invite (a link opens with them underneath), never a second tab bar on top.
 */
export default function ClosetInviteRoute() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  const joinSheet = useJoinSheet();
  const retrySession = useRetrySession();
  const customer = useSessionState().status === 'customer';
  return (
    <ClosetJoinScreen
      token={token}
      onJoined={(id) => router.replace({ pathname: '/closets/[id]', params: { id } })}
      onJoin={joinSheet.open}
      onClose={() => router.dismissTo(customer ? '/closets' : '/')}
      onRetrySession={retrySession}
    />
  );
}
