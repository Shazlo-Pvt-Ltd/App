import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { BagCardScreen } from '../../features/cart';
import { ProductDetailsBody } from '../../features/products';

/** A piece in the bag on its own card, opened from My Bag. */
export default function BagCardRoute() {
  const { lineId } = useLocalSearchParams<{ lineId: string }>();
  const router = useRouter();
  return (
    <RequireAccount area="bag">
      <BagCardScreen
        lineId={lineId}
        onBack={() => router.back()}
        renderDetails={(productId) => <ProductDetailsBody productId={productId} />}
      />
    </RequireAccount>
  );
}
