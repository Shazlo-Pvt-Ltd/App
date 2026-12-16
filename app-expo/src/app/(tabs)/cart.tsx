import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { RequireAccount } from '../../application/RequireAccount';
import { CartScreen } from '../../features/cart';

/** My Bag, for customers. The bag is asked for again each time the tab comes into view (section 8). */
export default function CartRoute() {
  const router = useRouter();
  const [visit, setVisit] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
    }, []),
  );
  return (
    <RequireAccount area="bag">
      <CartScreen
        visit={visit}
        onCheckout={() => router.push('/checkout/address')}
        onStartSwiping={() => router.navigate('/')}
        onOpen={(lineId) => router.push({ pathname: '/bag/[lineId]', params: { lineId } })}
      />
    </RequireAccount>
  );
}
