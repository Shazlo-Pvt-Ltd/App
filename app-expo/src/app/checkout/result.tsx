import { useRouter } from 'expo-router';

import { CheckoutResultScreen } from '../../features/checkout';

/** After Place order: placed, finishing, stopped or not placed. Each way out leaves checkout. */
export default function CheckoutResultRoute() {
  const router = useRouter();
  return (
    <CheckoutResultScreen
      onViewOrders={() => {
        router.dismissTo('/cart');
        router.push('/orders');
      }}
      onKeepSwiping={() => router.dismissTo('/')}
      onBackToBag={() => router.dismissTo('/cart')}
    />
  );
}
