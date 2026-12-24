import { useFocusEffect, useIsFocused, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { useJoinSheet } from '../../application/JoinSheet';
import { isOnboardingDone } from '../../application/onboarding';
import { useAddToBag } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { DeckScreen } from '../../features/feed';
import { ProductDetailsBody } from '../../features/products';
import { env } from '../../lib/env';
import { useRetrySession } from '../../session/SessionProvider';

/**
 * Discover. On a device that has not seen onboarding yet, it opens Welcome instead. Only when
 * Discover itself is in front: a link straight to another screen still opens that screen. A guest's
 * up- or down-swipe opens the Join Shazlo sheet. The coins pill follows the build's flag and shows 0
 * until Core has a coin balance. The deck takes the shared filters only while Discover is in front.
 * The filters row opens Filters at the pill's section.
 */
export default function DiscoverRoute() {
  const router = useRouter();
  const addToBag = useAddToBag();
  const saveToCloset = useSaveToCloset();
  const joinSheet = useJoinSheet();
  const retrySession = useRetrySession();
  const done = isOnboardingDone();
  const focused = useIsFocused();
  useFocusEffect(
    useCallback(() => {
      if (!isOnboardingDone()) router.replace('/welcome');
    }, [router]),
  );
  return done ? (
    <>
      <DeckScreen
        onProfile={() => router.push('/profile')}
        onJoin={joinSheet.open}
        coinsEnabled={env().features.mysteryCoins}
        coinCount={0}
        renderDetails={(id) => <ProductDetailsBody productId={id} />}
        onAddToBag={addToBag}
        onSaveToCloset={saveToCloset.ask}
        active={focused}
        onOpenFilters={(section) => router.push({ pathname: '/filters', params: { section } })}
        onRetrySession={retrySession}
      />
      {saveToCloset.sheet}
    </>
  ) : null;
}
