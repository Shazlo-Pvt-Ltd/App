import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../../../application/RequireAccount';
import { useAddToBag } from '../../../../features/cart';
import { ClosetPieceScreen } from '../../../../features/closets';
import { ProductDetailsBody } from '../../../../features/products';

/** A piece in a closet on its own card, opened from the closet. */
export default function ClosetPieceRoute() {
  const { id, productId } = useLocalSearchParams<{ id: string; productId: string }>();
  const router = useRouter();
  const addToBag = useAddToBag();
  return (
    <RequireAccount area="closets">
      <ClosetPieceScreen
        closetId={id}
        productId={productId}
        onBack={() => router.back()}
        addVariant={addToBag}
        renderDetails={(product) => <ProductDetailsBody productId={product} />}
      />
    </RequireAccount>
  );
}
