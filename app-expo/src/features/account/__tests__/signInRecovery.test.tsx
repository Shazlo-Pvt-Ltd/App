/**
 * Sign in when Core cannot be reached, with the real session lifecycle and account actions: the
 * session ends in `error`, where the screen offers Try again (it used to stay disabled for good).
 */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type * as React from 'react';

import { initI18n } from '../../../lib/i18n';
import { createAccountActions, type AccountActions } from '../../../session/accountActions';
import { createSessionLifecycle, type SessionLifecycle } from '../../../session/sessionLifecycle';
import { SignInScreen } from '../screens/SignInScreen';

type Client = { stop(): void };

let mockLifecycle: SessionLifecycle<Client>;
let mockActions: AccountActions;

jest.mock('../../../session/SessionProvider', () => ({
  useSessionState: () => {
    const { useSyncExternalStore } = jest.requireActual<typeof React>('react');
    return useSyncExternalStore(mockLifecycle.subscribe, () => mockLifecycle.getSnapshot().state);
  },
  useAccountActions: () => mockActions,
  useSignUpActions: () => ({ continueWithGoogle: jest.fn() }),
}));

beforeAll(() => {
  initI18n();
});

const onDone = jest.fn();
let network: { core: boolean; firebase: boolean };
let uid: string;

beforeEach(async () => {
  jest.clearAllMocks();
  network = { core: true, firebase: true };
  uid = 'guest-uid';
  mockLifecycle = createSessionLifecycle<Client>({
    currentUid: () => uid,
    signInAnonymously: async () => uid,
    signOut: async () => undefined,
    createClient: () => ({ stop: () => undefined }),
    startSession: async () => {
      if (!network.core) throw new Error('network');
      return uid === 'guest-uid' ? 'GUEST' : 'CUSTOMER';
    },
    classifyFailure: () => 'offline',
    log: { warn: () => undefined, error: () => undefined },
  });
  mockActions = createAccountActions(mockLifecycle, {
    signInWithEmail: async () => {
      if (!network.firebase) throw Object.assign(new Error('offline'), { code: 'auth/network-request-failed' });
      uid = 'customer-uid';
      return uid;
    },
    sendPasswordResetEmail: async () => undefined,
  });
  await mockLifecycle.start();
  await render(
    <SignInScreen
      onDone={onDone}
      onCreateAccount={jest.fn()}
      onFinishSignUp={jest.fn()}
      onBack={jest.fn()}
      onRetrySession={() => void mockLifecycle.retryStart()}
    />,
  );
});

async function signIn() {
  await fireEvent.changeText(screen.getByLabelText('Email'), 'riya@example.com');
  await fireEvent.changeText(screen.getByLabelText('Password'), 'secret-1');
  await fireEvent.press(screen.getByRole('button', { name: 'Sign in' }));
}

const tryAgain = () => fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

describe('Sign in without a connection', () => {
  it('can be tried again once the connection is back', async () => {
    network = { core: false, firebase: false };
    await signIn();
    expect(screen.getByRole('header', { name: 'You are offline' })).toBeTruthy();

    network = { core: true, firebase: true };
    await tryAgain();
    expect(mockLifecycle.getSnapshot().state.status).toBe('guest');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(onDone).not.toHaveBeenCalled();

    await signIn();
    expect(mockLifecycle.getSnapshot().state.status).toBe('customer');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('closes once a sign-in that reached Firebase but not Core is started again', async () => {
    network = { core: false, firebase: true };
    await signIn();
    expect(onDone).not.toHaveBeenCalled();

    network.core = true;
    await act(() => mockLifecycle.retryStart()); // Also what coming back to the front does.
    expect(mockLifecycle.getSnapshot().state.status).toBe('customer');
    expect(onDone).toHaveBeenCalledTimes(1);
  });
});
