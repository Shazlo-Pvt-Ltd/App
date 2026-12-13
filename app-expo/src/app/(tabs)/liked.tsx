import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { LikedScreen } from '../../features/liked';

/** Liked. The list is asked for again each time the tab comes into view (architecture section 8). */
export default function LikedRoute() {
  const router = useRouter();
  const [visit, setVisit] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
    }, []),
  );
  return (
    <LikedScreen
      visit={visit}
      onStartSwiping={() => router.navigate('/')}
      onOpen={(id) => router.push({ pathname: '/liked/[id]', params: { id } })}
    />
  );
}
