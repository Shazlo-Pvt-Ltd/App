import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { isOnboardingDone } from '../../application/onboarding';
import { useAddToBag } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { DeckScreen } from '../../features/feed';
import { ProductDetailsBody } from '../../features/products';

/**
 * Discover. On a device that has not seen onboarding yet, it opens Welcome instead. Only when
 * Discover itself is in front: a link straight to another screen still opens that screen.
 */
export default function DiscoverRoute() {
  const router = useRouter();
  const addToBag = useAddToBag();
  const saveToCloset = useSaveToCloset();
  const done = isOnboardingDone();
  useFocusEffect(
    useCallback(() => {
      if (!isOnboardingDone()) router.replace('/welcome');
    }, [router]),
  );
  return done ? (
    <>
      <DeckScreen
        onProfile={() => router.push('/profile')}
        onJoin={() => router.push('/sign-up')}
        renderDetails={(id) => <ProductDetailsBody productId={id} />}
        onAddToBag={addToBag}
        onSaveToCloset={saveToCloset.ask}
        onOpenFilters={(gender, tab) =>
          router.push({ pathname: '/filters', params: tab ? { gender, tab } : { gender } })
        }
      />
      {saveToCloset.sheet}
    </>
  ) : null;
}
