import { useEffect, useRef } from 'react';

import type { SessionState } from '../../session/domain/session';

/**
 * A sign-in can reach Firebase and then fail to reach Core, which leaves the session in `error`. Once
 * it is started again (Try again, or the app back in the foreground) and turns out to hold a customer,
 * there is nothing left to do on Sign in or Sign up, so they close.
 */
export function useDoneOnceRecovered(status: SessionState['status'], onDone: () => void): void {
  const failed = useRef(false);
  useEffect(() => {
    if (status === 'error') {
      failed.current = true;
    } else if (status === 'guest') {
      // Recovered with nobody signed in: the form works again and closes itself as usual.
      failed.current = false;
    } else if (failed.current && status === 'customer') {
      failed.current = false;
      onDone();
    }
  }, [status, onDone]);
}
