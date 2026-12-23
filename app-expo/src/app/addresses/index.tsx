import { useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { AddressListScreen } from '../../features/addresses';

/** Addresses, opened from Profile. */
export default function AddressesRoute() {
  const router = useRouter();
  return (
    <RequireAccount area="addresses">
      <AddressListScreen
        onBack={() => router.back()}
        onAdd={() => router.push('/addresses/edit')}
        onEdit={(id) => router.push({ pathname: '/addresses/edit', params: { id } })}
      />
    </RequireAccount>
  );
}
