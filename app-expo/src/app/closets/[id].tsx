import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { useAddToBag, useBagVariantIds } from '../../features/cart';
import { ClosetDetailScreen } from '../../features/closets';

/** One closet, from My Closets or after joining it. */
export default function ClosetDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const addToBag = useAddToBag();
  const bagVariantIds = useBagVariantIds();
  return (
    <RequireAccount area="closets">
      <ClosetDetailScreen
        closetId={id}
        // Opened straight after joining from a link, there may be nothing underneath.
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/closets'))}
        onOpenPiece={(productId) =>
          router.push({ pathname: '/closets/[id]/piece/[productId]', params: { id, productId } })
        }
        onShare={() => router.push({ pathname: '/closets/[id]/share', params: { id } })}
        onLeft={() => router.dismissTo('/closets')}
        onDeleted={() => router.dismissTo('/closets')}
        addVariant={addToBag}
        // Add to bag goes on to My Bag (S-24 → S-28): back down to the tabs, on the Bag tab. Pushing
        // '/cart' would stack a second tab bar over the closet.
        onAddedToBag={() => router.dismissTo('/cart')}
        bagVariantIds={bagVariantIds}
      />
    </RequireAccount>
  );
}
