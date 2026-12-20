import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { useAddToBag } from '../../features/cart';
import { ClosetDetailScreen } from '../../features/closets';

/** One closet, from My Closets or after joining it. */
export default function ClosetDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const addToBag = useAddToBag();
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
        addVariant={addToBag}
      />
    </RequireAccount>
  );
}
