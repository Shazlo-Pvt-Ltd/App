import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

import type { CheckoutEngine, CheckoutState } from './checkoutEngine';

/**
 * The checkout engine of the identity signed in now. The application layer provides it and swaps
 * it when the identity changes (architecture section 9); null while no database is open.
 */
export interface CheckoutHub {
  engine(): CheckoutEngine | null;
  /** Told when the engine is attached or detached. */
  subscribe(listener: () => void): () => void;
}

const CheckoutContext = createContext<CheckoutHub | null>(null);

export function CheckoutProvider({ hub, children }: { hub: CheckoutHub; children: ReactNode }) {
  return <CheckoutContext.Provider value={hub}>{children}</CheckoutContext.Provider>;
}

const NO_ENGINE = { engine: null, state: null } as const;

function subscribeToEngine(hub: CheckoutHub, listener: () => void): () => void {
  let detachEngine = hub.engine()?.subscribe(listener);
  const detachHub = hub.subscribe(() => {
    detachEngine?.();
    detachEngine = hub.engine()?.subscribe(listener);
    listener();
  });
  return () => {
    detachHub();
    detachEngine?.();
  };
}

/** The engine and its state; re-renders on every phase change and when the identity changes. */
export function useCheckout(): { engine: CheckoutEngine | null; state: CheckoutState | null } {
  const hub = useContext(CheckoutContext);
  if (!hub) throw new Error('useCheckout must be used inside CheckoutProvider');
  const state = useSyncExternalStore(
    (listener) => subscribeToEngine(hub, listener),
    () => hub.engine()?.getState() ?? null,
  );
  const engine = hub.engine();
  return engine && state ? { engine, state } : NO_ENGINE;
}
