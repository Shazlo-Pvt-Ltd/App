/**
 * Keeps the checkout engine of the identity signed in now, and only that one (architecture
 * sections 9 and 11.2). The database host attaches it when the identity's database opens and
 * detaches it just before it closes, so the engine always writes to its own person's pointer.
 *
 * - On attaching, an attempt left from before (the app closed, or a sign-out mid-order) is
 *   reconciled with Core.
 * - Coming back to the foreground, or the network coming back, asks Core again while the
 *   outcome is unknown.
 */
import type { ApolloClient } from '@apollo/client';

import type { CheckoutEngine, CheckoutHub } from '../features/checkout';
import type { Database } from '../infrastructure/storage/userDb';
import type { AppStateSource } from './backgroundFlush';

export interface CheckoutHostDeps {
  createEngine(db: Database, client: ApolloClient): CheckoutEngine;
  appState: AppStateSource;
  /** Calls the listener each time the network comes back; returns what stops it. */
  onReconnect(listener: () => void): () => void;
}

export interface CheckoutHost extends CheckoutHub {
  /** For the database host: returns what detaches the engine before the database closes. */
  attach(db: Database, client: ApolloClient): () => void;
}

export function createCheckoutHost(deps: CheckoutHostDeps): CheckoutHost {
  const listeners = new Set<() => void>();
  let current: CheckoutEngine | null = null;

  function notify(): void {
    listeners.forEach((listener) => listener());
  }

  deps.appState.addEventListener('change', (status) => {
    if (status === 'active') void current?.reconcileNow();
  });
  deps.onReconnect(() => void current?.reconcileNow());

  return {
    engine: () => current,

    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    attach(db, client) {
      const engine = deps.createEngine(db, client);
      current = engine;
      notify();
      void engine.resume();
      return () => {
        engine.dispose();
        if (current === engine) current = null;
        notify();
      };
    },
  };
}
