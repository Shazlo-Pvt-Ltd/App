import { RequireAccount } from '../../application/RequireAccount';
import { AddressEditScreen } from '../../features/addresses';

export default function AddressEditRoute() {
  return (
    <RequireAccount area="addresses">
      <AddressEditScreen />
    </RequireAccount>
  );
}
