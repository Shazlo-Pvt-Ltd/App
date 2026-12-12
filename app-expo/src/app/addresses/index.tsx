import { RequireAccount } from '../../application/RequireAccount';
import { AddressListScreen } from '../../features/addresses';

export default function AddressesRoute() {
  return (
    <RequireAccount area="addresses">
      <AddressListScreen />
    </RequireAccount>
  );
}
