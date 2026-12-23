import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { RequireAccount } from '../../application/RequireAccount';
import { CartScreen } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';

/** My Bag, for customers. The bag is asked for again each time the tab comes into view (section 8). */
export default function CartRoute() {
  const router = useRouter();
  const [visit, setVisit] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
    }, []),
  );
  const saveToCloset = useSaveToCloset();
  return (
    <RequireAccount area="bag">
      <CartScreen
        visit={visit}
        onCheckout={() => router.push('/checkout/review')}
        onStartSwiping={() => router.navigate('/')}
        onOpen={(lineId) => router.push({ pathname: '/bag/[lineId]', params: { lineId } })}
        onSizeGuide={(lineId) => router.push({ pathname: '/bag/[lineId]', params: { lineId, face: 'sizeGuide' } })}
        onMoveToCloset={(line) => saveToCloset.ask({ ...line.product, variants: [line.variant] })}
      />
      {saveToCloset.sheet}
    </RequireAccount>
  );
}
