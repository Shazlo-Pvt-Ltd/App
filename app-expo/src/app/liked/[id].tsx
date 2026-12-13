import { useLocalSearchParams, useRouter } from 'expo-router';

import { useAddToBag } from '../../features/cart';
import { LikedCardScreen } from '../../features/liked';
import { ProductDetailsBody } from '../../features/products';

/** A liked piece on its own card, opened from Liked Stuff. */
export default function LikedCardRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const addToBag = useAddToBag();
  return (
    <LikedCardScreen
      productId={id}
      onBack={() => router.back()}
      onJoin={() => router.push('/sign-up')}
      onAddToBag={addToBag}
      renderDetails={(productId) => <ProductDetailsBody productId={productId} />}
    />
  );
}
