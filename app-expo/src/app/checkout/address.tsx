import { useLocalSearchParams, useRouter } from 'expo-router';

import { AddressListScreen } from '../../features/addresses';

/**
 * Addresses in pick mode, from Change on the review (S-31 to S-32): the address tapped goes back to
 * the review. Edit, Delete, Make default and Add a new address work as they do from Profile.
 */
export default function CheckoutAddressRoute() {
  const { selected } = useLocalSearchParams<{ selected?: string }>();
  const router = useRouter();
  return (
    <AddressListScreen
      pick={{
        selectedId: selected ?? null,
        onPick: (addressId) => router.dismissTo({ pathname: '/checkout/review', params: { addressId } }),
      }}
      onBack={() => router.back()}
      onAdd={() => router.push('/addresses/edit')}
      onEdit={(id) => router.push({ pathname: '/addresses/edit', params: { id } })}
    />
  );
}
