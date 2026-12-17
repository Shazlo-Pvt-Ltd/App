import { useLocalSearchParams, useRouter } from 'expo-router';

import { AddressPickScreen } from '../../features/addresses';

/** Delivery address, from Change on the review: the address picked goes back to the review. */
export default function CheckoutAddressRoute() {
  const { selected } = useLocalSearchParams<{ selected?: string }>();
  const router = useRouter();
  return (
    <AddressPickScreen
      selectedId={selected ?? null}
      onPick={(addressId) => router.dismissTo({ pathname: '/checkout/review', params: { addressId } })}
      onBack={() => router.back()}
      onAdd={() => router.push('/addresses/edit')}
    />
  );
}
