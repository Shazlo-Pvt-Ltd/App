import { createFirebaseAuthPort, type FirebaseAuthDeps } from '../authPort';

function deps(overrides: Partial<FirebaseAuthDeps> = {}): FirebaseAuthDeps {
  return {
    currentUid: () => 'uid-a',
    getIdToken: async (force) => (force ? 'fresh-token' : 'cached-token'),
    getAppCheckToken: async () => 'app-check-token',
    ...overrides,
  };
}

describe('createFirebaseAuthPort', () => {
  it('sends no token when no one is signed in', async () => {
    const getIdToken = jest.fn(async () => 'token');
    const port = createFirebaseAuthPort(deps({ currentUid: () => null, getIdToken }));
    expect(await port.getIdToken()).toBeNull();
    expect(getIdToken).not.toHaveBeenCalled();
  });

  it('reads the cached token without forcing a refresh', async () => {
    const port = createFirebaseAuthPort(deps());
    expect(await port.getIdToken()).toBe('cached-token');
  });

  it('shares one forced refresh between requests that fail together', async () => {
    let finish: (token: string) => void = () => undefined;
    const getIdToken = jest.fn(
      (force: boolean) => new Promise<string>((resolve) => (force ? (finish = resolve) : resolve('cached'))),
    );
    const port = createFirebaseAuthPort(deps({ getIdToken }));

    const first = port.refreshIdToken();
    const second = port.refreshIdToken();
    finish('fresh');
    await Promise.all([first, second]);

    expect(getIdToken).toHaveBeenCalledTimes(1);
    expect(getIdToken).toHaveBeenCalledWith(true);
  });

  it('starts a new refresh once the previous one has settled, even after a failure', async () => {
    const getIdToken = jest.fn().mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce('fresh');
    const port = createFirebaseAuthPort(deps({ getIdToken }));

    await expect(port.refreshIdToken()).rejects.toThrow('network');
    await expect(port.refreshIdToken()).resolves.toBeUndefined();
    expect(getIdToken).toHaveBeenCalledTimes(2);
  });

  it('passes the App Check token through', async () => {
    expect(await createFirebaseAuthPort(deps()).getAppCheckToken()).toBe('app-check-token');
  });

  it('sends the request without App Check when the provider fails', async () => {
    const port = createFirebaseAuthPort(deps({ getAppCheckToken: () => Promise.reject(new Error('no integrity')) }));
    expect(await port.getAppCheckToken()).toBeNull();
  });

  it('never holds a request up waiting for App Check', async () => {
    jest.useFakeTimers();
    try {
      const port = createFirebaseAuthPort(deps({ getAppCheckToken: () => new Promise<string>(() => undefined) }), 50);
      const token = port.getAppCheckToken();
      jest.advanceTimersByTime(50);
      expect(await token).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
