import { GoogleSignin } from '@react-native-google-signin/google-signin';

import { logger } from '../../monitoring/logger';
import { configureGoogleSignIn, getGoogleAccount } from '../google';

jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    configure: jest.fn(),
    hasPlayServices: jest.fn(async () => true),
    signOut: jest.fn(async () => null),
    signIn: jest.fn(async () => ({
      type: 'success',
      data: { idToken: 'google-id-token', user: { givenName: 'Riya' } },
    })),
  },
}));

const google = jest.mocked(GoogleSignin);

beforeAll(() => {
  configureGoogleSignIn('web-client-id');
});

beforeEach(() => {
  jest.clearAllMocks();
});

describe('getGoogleAccount', () => {
  it('forgets the last Google account before opening the picker, so the person always chooses', async () => {
    const order: string[] = [];
    google.signOut.mockImplementationOnce(async () => {
      order.push('signOut');
      return null;
    });
    google.signIn.mockImplementationOnce(async () => {
      order.push('signIn');
      return { type: 'success', data: { idToken: 'google-id-token', user: { givenName: 'Riya' } } } as never;
    });

    expect(await getGoogleAccount()).toEqual({ idToken: 'google-id-token', givenName: 'Riya' });
    expect(order).toEqual(['signOut', 'signIn']);
  });

  it('still opens the picker when forgetting the last account fails, and says so', async () => {
    const warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    google.signOut.mockRejectedValueOnce(new Error('no previous sign-in'));

    expect(await getGoogleAccount()).toEqual({ idToken: 'google-id-token', givenName: 'Riya' });
    expect(google.signIn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('Could not clear the last Google account', { message: 'no previous sign-in' });
    warn.mockRestore();
  });

  it('returns null when the person closes the picker', async () => {
    google.signIn.mockResolvedValueOnce({ type: 'cancelled', data: null } as never);
    expect(await getGoogleAccount()).toBeNull();
  });
});
