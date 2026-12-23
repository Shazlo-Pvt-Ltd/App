import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { BagCardScreen } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { ProductDetailsBody } from '../../features/products';

/**
 * A piece in the bag on its own card, opened from My Bag. `?face=sizeGuide` opens it on its size
 * guide (a bag line's Size guide).
 */
export default function BagCardRoute() {
  const { lineId, face } = useLocalSearchParams<{ lineId: string; face?: string }>();
  const router = useRouter();
  const saveToCloset = useSaveToCloset();
  return (
    <RequireAccount area="bag">
      <BagCardScreen
        lineId={lineId}
        initialFace={face === 'sizeGuide' ? 'sizeGuide' : undefined}
        onBack={() => router.back()}
        renderDetails={(productId) => <ProductDetailsBody productId={productId} />}
        onMoveToCloset={(line) => saveToCloset.ask({ ...line.product, variants: [line.variant] })}
      />
      {saveToCloset.sheet}
    </RequireAccount>
  );
}
