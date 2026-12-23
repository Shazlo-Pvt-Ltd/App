import { useLocalSearchParams, useRouter } from 'expo-router';

import { useJoinSheet } from '../../application/JoinSheet';
import { useAddToBag } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { LikedCardScreen } from '../../features/liked';
import { ProductDetailsBody } from '../../features/products';
import { useTranslation } from '../../lib/i18n';

/**
 * A product on its own card, opened from its share link (`/p/<name>--<id>`). The same card as a
 * liked piece's, headed "Product": the design has no page of its own for a shared product. A
 * guest's Add buttons open the Join sheet.
 */
export default function ProductRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { t } = useTranslation();
  const joinSheet = useJoinSheet();
  const addToBag = useAddToBag();
  const saveToCloset = useSaveToCloset();
  return (
    <>
      <LikedCardScreen
        productId={id}
        title={t('screens.product')}
        // Opened from a link, there may be nothing underneath: Discover instead.
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/'))}
        onJoin={joinSheet.open}
        onAddToBag={addToBag}
        renderDetails={(productId) => <ProductDetailsBody productId={productId} />}
        onSaveToCloset={saveToCloset.ask}
      />
      {saveToCloset.sheet}
    </>
  );
}
