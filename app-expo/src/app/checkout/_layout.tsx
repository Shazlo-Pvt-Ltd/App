import { Stack } from 'expo-router';

import { RequireAccount } from '../../application/RequireAccount';

/** Every checkout step needs an account, so the whole stack is gated once here. */
export default function CheckoutLayout() {
  return (
    <RequireAccount area="checkout">
      <Stack screenOptions={{ headerShown: false }} />
    </RequireAccount>
  );
}
