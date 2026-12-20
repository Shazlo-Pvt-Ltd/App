import { useLocalSearchParams, useRouter } from 'expo-router';

import { useAddToBag } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { LikedCardScreen } from '../../features/liked';
import { ProductDetailsBody } from '../../features/products';
import { useTranslation } from '../../lib/i18n';

/**
 * A product on its own card, opened from its share link (`/p/<name>--<id>`). The same card as a
 * liked piece's (design screen "LikedCard"), headed "Product": the canvas has no page of its own
 * for a shared product.
 */
export default function ProductRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const addToBag = useAddToBag();
  const saveToCloset = useSaveToCloset();
  return (
    <>
      <LikedCardScreen
        productId={id}
        heading={{ title: t('screens.product'), back: t('product.backTo') }}
        // Opened from a link, there may be nothing underneath: Discover instead.
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        onJoin={() => router.push('/sign-up')}
        onAddToBag={addToBag}
        renderDetails={(productId) => <ProductDetailsBody productId={productId} />}
        onSaveToCloset={saveToCloset.ask}
      />
      {saveToCloset.sheet}
    </>
  );
}
