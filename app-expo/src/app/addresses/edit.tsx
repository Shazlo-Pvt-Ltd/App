import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';
import { AddressEditScreen } from '../../features/addresses';

/** New address (no id) or Edit address, opened from Addresses. */
export default function AddressEditRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const router = useRouter();
  return (
    <RequireAccount area="addresses">
      <AddressEditScreen addressId={id ?? null} onBack={() => router.back()} onSaved={() => router.back()} />
    </RequireAccount>
  );
}
