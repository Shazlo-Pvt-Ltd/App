import { AppError } from '../../infrastructure/graphql/errors';
import { openPrefs, PREF_KEYS } from '../../infrastructure/storage/prefs';
import { createSessionLifecycle } from '../../session/sessionLifecycle';
import { appearanceStoreOver, signOutOfDevice } from '../bootstrap';

const quietLog = () => ({ warn: jest.fn() });

describe('signOutOfDevice', () => {
  it('forgets the last Discover collection, then signs out of Google and Firebase', async () => {
    const prefs = openPrefs();
    prefs.setString(PREF_KEYS.deckCollection, '0a1b2c3d:man');
    prefs.setBoolean(PREF_KEYS.onboardingDone, true);
    const order: string[] = [];

    await signOutOfDevice(
      prefs,
      {
        google: async () => {
          order.push(`google (collection ${prefs.getString(PREF_KEYS.deckCollection) ?? 'gone'})`);
        },
        firebase: async () => {
          order.push('firebase');
        },
      },
      quietLog(),
    );

    expect(order).toEqual(['google (collection gone)', 'firebase']);
    expect(prefs.getString(PREF_KEYS.deckCollection)).toBeUndefined();
    // Device-wide prefs stay: onboarding is per phone, not per person.
    expect(prefs.getBoolean(PREF_KEYS.onboardingDone)).toBe(true);
  });

  it('keeps the Appearance choice: it belongs to the phone, not the person (decision D2)', async () => {
    const prefs = openPrefs();
    prefs.setString(PREF_KEYS.appearance, 'dark');

    await signOutOfDevice(prefs, { google: async () => undefined, firebase: async () => undefined }, quietLog());

    expect(prefs.getString(PREF_KEYS.appearance)).toBe('dark');
    expect(appearanceStoreOver(prefs).read()).toBe('dark');
  });

  it('still signs out of Firebase when signing out of Google fails, and says so', async () => {
    const prefs = openPrefs();
    prefs.setString(PREF_KEYS.deckCollection, '0a1b2c3d:woman');
    const firebase = jest.fn(async () => undefined);
    const log = quietLog();

    await expect(
      signOutOfDevice(
        prefs,
        {
          google: async () => {
            throw new Error('Play services missing');
          },
          firebase,
        },
        log,
      ),
    ).resolves.toBeUndefined();

    expect(firebase).toHaveBeenCalledTimes(1);
    expect(prefs.getString(PREF_KEYS.deckCollection)).toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith('Google sign-out failed', { message: 'Play services missing' });
  });

  it('passes a Firebase failure on: Firebase then still holds the identity', async () => {
    const prefs = openPrefs();

    await expect(
      signOutOfDevice(
        prefs,
        {
          google: async () => undefined,
          firebase: async () => {
            throw new Error('storage');
          },
        },
        quietLog(),
      ),
    ).rejects.toThrow('storage');
  });

  it('lets a deletion end as a fresh guest on a phone where Google sign-out fails', async () => {
    const deleted = new AppError({
      kind: 'core',
      code: 'unauthenticated',
      message: 'deleted',
      extra: { reason: 'revoked' },
    });
    const firebase = { uid: 'u1' as string | null };
    const goneUids = new Set<string>();
    const prefs = openPrefs();
    const lifecycle = createSessionLifecycle<{ uid: string | null; stop(): void }>({
      currentUid: () => firebase.uid,
      signInAnonymously: async () => {
        firebase.uid = 'guest-2';
        return firebase.uid;
      },
      signOut: () =>
        signOutOfDevice(
          prefs,
          {
            google: async () => {
              throw new Error('Play services missing');
            },
            firebase: async () => {
              firebase.uid = null;
            },
          },
          quietLog(),
        ),
      createClient: (uid) => ({ uid, stop: () => undefined }),
      startSession: async (client) => {
        if (client.uid !== null && goneUids.has(client.uid)) throw deleted;
        return client.uid === 'u1' ? 'CUSTOMER' : 'GUEST';
      },
      classifyFailure: () => 'service_unavailable',
      log: { warn: jest.fn(), error: jest.fn() },
    });
    await lifecycle.start();
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'customer', uid: 'u1' });

    // Core commits the deletion; from now on it refuses u1.
    expect(lifecycle.beginDeletion()).toBe(true);
    goneUids.add('u1');
    await lifecycle.finishDeletion();
    // The guest start that finishDeletion began without waiting.
    await lifecycle.start();

    expect(firebase.uid).toBe('guest-2');
    expect(lifecycle.getSnapshot().state).toEqual({ status: 'guest', uid: 'guest-2' });
  });
});

describe('appearanceStoreOver', () => {
  it('reads System when nothing is stored, or the stored value is not a choice', () => {
    const prefs = openPrefs();
    prefs.remove(PREF_KEYS.appearance);
    const store = appearanceStoreOver(prefs);

    expect(store.read()).toBe('system');

    prefs.setString(PREF_KEYS.appearance, 'auto');
    expect(store.read()).toBe('system');

    prefs.setString(PREF_KEYS.appearance, 'DARK');
    expect(store.read()).toBe('system');
  });

  it('writes the choice under the appearance key, and reads it back', () => {
    const prefs = openPrefs();
    const store = appearanceStoreOver(prefs);

    store.write('light');

    expect(prefs.getString(PREF_KEYS.appearance)).toBe('light');
    expect(store.read()).toBe('light');

    store.write('system');
    expect(prefs.getString(PREF_KEYS.appearance)).toBe('system');
    expect(store.read()).toBe('system');
  });
});
