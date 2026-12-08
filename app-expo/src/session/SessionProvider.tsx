import type { ApolloClient } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';

import type { SessionState } from './domain/session';
import type { SessionLifecycle } from './sessionLifecycle';

const SessionContext = createContext<SessionState | null>(null);

/**
 * Gives every screen the session state, and the Apollo client for the identity signed in right
 * now. A new identity gets a new client, so the provider swaps it and the old one is gone.
 */
export function SessionProvider({
  lifecycle,
  children,
}: {
  lifecycle: SessionLifecycle<ApolloClient>;
  children: ReactNode;
}) {
  const { state, client } = useSyncExternalStore(lifecycle.subscribe, lifecycle.getSnapshot);
  return (
    <SessionContext.Provider value={state}>
      <ApolloProvider client={client}>{children}</ApolloProvider>
    </SessionContext.Provider>
  );
}

export function useSessionState(): SessionState {
  const state = useContext(SessionContext);
  if (!state) throw new Error('useSessionState must be used inside SessionProvider');
  return state;
}
