import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { RequireAccount } from '../../application/RequireAccount';
import { OrderListScreen } from '../../features/orders';

/** Your orders, from Profile or after placing an order. Asked for again each time it comes into view. */
export default function OrdersRoute() {
  const router = useRouter();
  const [visit, setVisit] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
    }, []),
  );
  return (
    <RequireAccount area="orders">
      <OrderListScreen
        visit={visit}
        onBack={() => router.back()}
        onOpen={(id) => router.push({ pathname: '/orders/[id]', params: { id } })}
        onStartSwiping={() => router.navigate('/')}
      />
    </RequireAccount>
  );
}
