import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../../../application/RequireAccount';
import { useAddToBag, useBagVariantIds } from '../../../../features/cart';
import { ClosetPieceScreen } from '../../../../features/closets';
import { ProductDetailsBody } from '../../../../features/products';

/** A piece in a closet on its own card, opened from the closet. */
export default function ClosetPieceRoute() {
  const { id, productId } = useLocalSearchParams<{ id: string; productId: string }>();
  const router = useRouter();
  const addToBag = useAddToBag();
  const bagVariantIds = useBagVariantIds();
  return (
    <RequireAccount area="closets">
      <ClosetPieceScreen
        closetId={id}
        productId={productId}
        onBack={() => router.back()}
        addVariant={addToBag}
        // Add to bag goes on to My Bag (S-25 → S-28): back down to the tabs, on the Bag tab. Pushing
        // '/cart' would stack a second tab bar over the closet.
        onAddedToBag={() => router.dismissTo('/cart')}
        bagVariantIds={bagVariantIds}
        renderDetails={(product) => <ProductDetailsBody productId={product} />}
      />
    </RequireAccount>
  );
}
