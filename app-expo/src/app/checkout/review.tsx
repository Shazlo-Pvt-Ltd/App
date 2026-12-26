import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';

import { useBagPieces } from '../../features/cart';
import { CheckoutReviewScreen } from '../../features/checkout';

/** Review your order, from Checkout in My Bag. Each time it comes into view counts as a visit. */
export default function CheckoutReviewRoute() {
  const { addressId } = useLocalSearchParams<{ addressId?: string }>();
  const router = useRouter();
  const bag = useBagPieces();
  const [visit, setVisit] = useState(0);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
    }, []),
  );
  const onResult = useCallback(() => router.replace('/checkout/result'), [router]);
  return (
    <CheckoutReviewScreen
      pickedAddressId={addressId ?? null}
      bag={bag}
      visit={visit}
      onBack={() => router.back()}
      onChangeAddress={(current) =>
        router.push(current ? { pathname: '/checkout/address', params: { selected: current } } : '/checkout/address')
      }
      onEditAddress={(id) => router.push({ pathname: '/addresses/edit', params: { id } })}
      onAddAddress={() => router.push('/addresses/edit')}
      onResult={onResult}
    />
  );
}
