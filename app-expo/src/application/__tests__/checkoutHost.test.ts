import type { ApolloClient } from '@apollo/client';
import type { AppStateStatus } from 'react-native';

import type { CheckoutEngine, StartInput } from '../../features/checkout';
import type { Database } from '../../infrastructure/storage/userDb';
import { createCheckoutHost } from '../checkoutHost';

function fakeEngine(): jest.Mocked<CheckoutEngine> {
  return {
    getState: jest.fn(),
    subscribe: jest.fn((_listener: () => void) => () => undefined),
    resume: jest.fn(async () => undefined),
    start: jest.fn(async (_input: StartInput) => undefined),
    confirm: jest.fn(async () => undefined),
    stop: jest.fn(async () => undefined),
    reconcileNow: jest.fn(async () => undefined),
    acknowledge: jest.fn(),
    dismissFailure: jest.fn(),
    dispose: jest.fn(),
  };
}

const db = {} as Database;
const client = {} as ApolloClient;

function setup() {
  let appStateListener: (status: AppStateStatus) => void = () => undefined;
  let reconnectListener: () => void = () => undefined;
  const engines: jest.Mocked<CheckoutEngine>[] = [];
  const host = createCheckoutHost({
    appState: {
      addEventListener: (_type, listener) => {
        appStateListener = listener;
        return { remove: () => undefined };
      },
    },
    onReconnect: (listener) => {
      reconnectListener = listener;
      return () => undefined;
    },
    createEngine: () => {
      const engine = fakeEngine();
      engines.push(engine);
      return engine;
    },
  });
  return {
    host,
    engines,
    appState: (status: AppStateStatus) => appStateListener(status),
    reconnect: () => reconnectListener(),
  };
}

describe('checkout host', () => {
  it('asks Core again when the network comes back, and does nothing without an engine', () => {
    const { host, engines, reconnect } = setup();
    reconnect();
    host.attach(db, client);
    reconnect();
    expect(engines[0]?.reconcileNow).toHaveBeenCalledTimes(1);
  });

  it('has no engine before a database is open', () => {
    expect(setup().host.engine()).toBeNull();
  });

  it("creates the identity's engine on its database and reconciles what was left from before", () => {
    const { host, engines } = setup();
    const listener = jest.fn();
    host.subscribe(listener);
    host.attach(db, client);
    expect(host.engine()).toBe(engines[0]);
    expect(engines[0]?.resume).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('disposes the engine when the identity goes, and never hands an old one to the next', () => {
    const { host, engines } = setup();
    const detachA = host.attach(db, client);
    detachA();
    expect(engines[0]?.dispose).toHaveBeenCalled();
    expect(host.engine()).toBeNull();
    host.attach(db, client);
    expect(host.engine()).toBe(engines[1]);
  });

  it('asks Core again when the app comes back to the foreground', () => {
    const { host, engines, appState } = setup();
    host.attach(db, client);
    appState('background');
    expect(engines[0]?.reconcileNow).not.toHaveBeenCalled();
    appState('active');
    expect(engines[0]?.reconcileNow).toHaveBeenCalledTimes(1);
  });
});
