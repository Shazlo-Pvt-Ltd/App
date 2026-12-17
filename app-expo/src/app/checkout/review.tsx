import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback } from 'react';

import { CheckoutReviewScreen } from '../../features/checkout';

/** Review your order, from Checkout in My Bag. */
export default function CheckoutReviewRoute() {
  const { addressId } = useLocalSearchParams<{ addressId?: string }>();
  const router = useRouter();
  const onPlaced = useCallback(() => router.replace('/checkout/result'), [router]);
  return (
    <CheckoutReviewScreen
      pickedAddressId={addressId ?? null}
      onBack={() => router.back()}
      onChangeAddress={(current) =>
        router.push(current ? { pathname: '/checkout/address', params: { selected: current } } : '/checkout/address')
      }
      onAddAddress={() => router.push('/addresses/edit')}
      onPlaced={onPlaced}
    />
  );
}
