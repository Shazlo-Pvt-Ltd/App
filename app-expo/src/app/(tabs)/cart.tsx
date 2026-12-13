import { RequireAccount } from '../../application/RequireAccount';
import { CartScreen } from '../../features/cart';

export default function CartRoute() {
  return (
    <RequireAccount area="bag">
      <CartScreen />
    </RequireAccount>
  );
}
