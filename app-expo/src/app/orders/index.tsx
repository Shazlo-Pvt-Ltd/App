import { RequireAccount } from '../../application/RequireAccount';
import { OrderListScreen } from '../../features/orders';

export default function OrdersRoute() {
  return (
    <RequireAccount area="orders">
      <OrderListScreen />
    </RequireAccount>
  );
}
