import { RequireAccount } from '../../application/RequireAccount';
import { OrderDetailScreen } from '../../features/orders';

export default function OrderDetailRoute() {
  return (
    <RequireAccount area="orders">
      <OrderDetailScreen />
    </RequireAccount>
  );
}
