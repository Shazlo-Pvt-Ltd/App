import type { ApolloClient } from '@apollo/client';
import { ApolloProvider } from '@apollo/client/react';
import { createContext, useCallback, useContext, useSyncExternalStore, type ReactNode } from 'react';

import type { AccountActions } from './accountActions';
import type { SessionState } from './domain/session';
import type { SessionLifecycle } from './sessionLifecycle';
import type { SignUpActions } from './signUpActions';

interface SessionContextValue {
  state: SessionState;
  actions: AccountActions;
  signUp: SignUpActions;
  retryStart: () => void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/**
 * Gives every screen the session state, what the account screens can do, and the Apollo client for
 * the identity signed in right now. A new identity gets a new client, so the provider swaps it and
 * the old one is gone.
 */
export function SessionProvider({
  lifecycle,
  actions,
  signUp,
  children,
}: {
  lifecycle: SessionLifecycle<ApolloClient>;
  actions: AccountActions;
  signUp: SignUpActions;
  children: ReactNode;
}) {
  const { state, client } = useSyncExternalStore(lifecycle.subscribe, lifecycle.getSnapshot);
  const retryStart = useCallback(() => void lifecycle.retryStart(), [lifecycle]);
  return (
    <SessionContext.Provider value={{ state, actions, signUp, retryStart }}>
      <ApolloProvider client={client}>{children}</ApolloProvider>
    </SessionContext.Provider>
  );
}

function useSessionContext(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('Session hooks must be used inside SessionProvider');
  return value;
}

export function useSessionState(): SessionState {
  return useSessionContext().state;
}

export function useAccountActions(): AccountActions {
  return useSessionContext().actions;
}

export function useSignUpActions(): SignUpActions {
  return useSessionContext().signUp;
}

/** For a Try again: starts the session again if it could not start. Does nothing otherwise. */
export function useRetrySession(): () => void {
  return useSessionContext().retryStart;
}
