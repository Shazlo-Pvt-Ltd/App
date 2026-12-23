import { useLocalSearchParams, useRouter } from 'expo-router';

import { RequireAccount } from '../../../application/RequireAccount';
import { ReturnItemsScreen } from '../../../features/orders';

/** Return items (S-37), from Order details. Back, and a sent request, lead back to the order. */
export default function ReturnItemsRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  // Opened from a link with nothing under it: the order takes its place. '/orders/[id]' is a
  // root-stack screen, not a tab, so this stacks no second tab bar.
  const back = () =>
    router.canGoBack() ? router.back() : router.replace({ pathname: '/orders/[id]', params: { id } });
  return (
    <RequireAccount area="orders">
      <ReturnItemsScreen orderId={id} onBack={back} onDone={back} />
    </RequireAccount>
  );
}
