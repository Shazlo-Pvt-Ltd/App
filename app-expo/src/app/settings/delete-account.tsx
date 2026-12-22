import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';

import { DeleteAccountScreen } from '../../features/account';
import { useSessionState } from '../../session/SessionProvider';

/**
 * S-43, the delete account dialog, drawn over Profile (a transparent modal on the root stack).
 * Profile shows its link to customers only, so anyone else came by a link: they go to Profile and
 * see nothing here.
 *
 * Whether the person may be here is read once, when the route opens: during a deletion the session
 * moves through leaving and a fresh guest, and that must not send the person away. When Core
 * refuses the identity while no attempt is in flight (the account is gone), the dialog itself ends
 * as after a deletion.
 *
 * It never pushes or replaces a tab path: from this root-stack screen that would stack a second tab
 * bar. Keep goes back to whatever is under the scrim. After the deletion (S-43's flow) the stack is
 * closed down to the tabs and they are replaced by Welcome, as Sign out does on Profile, so Welcome
 * is the only screen left and its Start swiping opens the one tab bar. The fresh guest boots behind.
 */
export default function DeleteAccountRoute() {
  const router = useRouter();
  const status = useSessionState().status;
  const [allowed] = useState(() => status === 'customer');
  const sentAway = useRef(false);

  useEffect(() => {
    if (allowed || sentAway.current) return;
    sentAway.current = true;
    // Profile, whatever is under the link: going back could land on another tab.
    router.dismissTo('/profile');
  }, [allowed, router]);

  if (!allowed) return null;
  return (
    <DeleteAccountScreen
      onKeep={() => (router.canGoBack() ? router.back() : router.dismissTo('/profile'))}
      onDeleted={() => {
        router.dismissAll();
        router.replace('/welcome');
      }}
      // In the dialog's place, so Back from the orders lands on Profile.
      onOpenOrders={() => router.replace('/orders')}
    />
  );
}
