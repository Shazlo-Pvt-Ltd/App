import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { useLikeProgress } from '../../features/feed';
import { LikedScreen } from '../../features/liked';

/**
 * Liked. The list is asked for again each time the tab comes into view (architecture section 8).
 * Likes still in the swipe queue show as "Saving…"; a like Core did not keep while the tab is in
 * view is mentioned once.
 */
export default function LikedRoute() {
  const router = useRouter();
  const [visit, setVisit] = useState(0);
  const [inViewSince, setInViewSince] = useState(() => Date.now());
  const progress = useLikeProgress(inViewSince);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
      setInViewSince(Date.now());
    }, []),
  );
  return (
    <LikedScreen
      visit={visit}
      saving={progress.saving}
      notKept={progress.notKept}
      onStartSwiping={() => router.navigate('/')}
      onOpen={(id) => router.push({ pathname: '/liked/[id]', params: { id } })}
    />
  );
}
