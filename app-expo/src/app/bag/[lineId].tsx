import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { BagCardScreen } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { ProductDetailsBody } from '../../features/products';

/** A piece in the bag on its own card, opened from My Bag. */
export default function BagCardRoute() {
  const { lineId } = useLocalSearchParams<{ lineId: string }>();
  const router = useRouter();
  const saveToCloset = useSaveToCloset();
  return (
    <RequireAccount area="bag">
      <BagCardScreen
        lineId={lineId}
        onBack={() => router.back()}
        renderDetails={(productId) => <ProductDetailsBody productId={productId} />}
        onMoveToCloset={(line) => saveToCloset.ask({ ...line.product, variants: [line.variant] })}
      />
      {saveToCloset.sheet}
    </RequireAccount>
  );
}
