import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { OrderDetailScreen } from '../../features/orders';

/** Order details, from Your orders. Return items opens on top of it. */
export default function OrderDetailRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  return (
    <RequireAccount area="orders">
      <OrderDetailScreen
        orderId={id}
        onBack={() => router.back()}
        onHelp={() => router.push('/help')}
        onReturn={() => router.push({ pathname: '/orders/[id]/return', params: { id } })}
      />
    </RequireAccount>
  );
}
