import { useLocalSearchParams, useRouter } from 'expo-router';

import { ClosetJoinScreen } from '../../features/closets';

/**
 * A closet invite link, `www.shazlo.store/c/<token>`, opened in the app (App Links). Anyone sees
 * the invite; a guest signs up or in over it, and comes back to it to join.
 */
export default function ClosetInviteRoute() {
  const { token } = useLocalSearchParams<{ token: string }>();
  const router = useRouter();
  return (
    <ClosetJoinScreen
      token={token}
      onJoined={(id) => router.replace({ pathname: '/closets/[id]', params: { id } })}
      onJoin={() => router.push('/sign-up')}
      onClose={() => (router.canGoBack() ? router.back() : router.replace('/'))}
    />
  );
}
