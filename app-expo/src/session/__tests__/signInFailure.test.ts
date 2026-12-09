import { classifySignInFailure, type SignInFailure } from '../signInFailure';

const firebaseError = (code: string) => Object.assign(new Error(code), { code });

describe('classifySignInFailure', () => {
  it.each<[string, SignInFailure]>([
    // Firebase answers the same for a wrong password and for an unknown email, on purpose.
    ['auth/invalid-credential', 'wrong_credentials'],
    ['auth/wrong-password', 'wrong_credentials'],
    ['auth/user-not-found', 'wrong_credentials'],
    ['auth/invalid-email', 'invalid_email'],
    ['auth/user-disabled', 'account_disabled'],
    ['auth/too-many-requests', 'too_many_attempts'],
    ['auth/network-request-failed', 'offline'],
    ['auth/operation-not-allowed', 'unknown'],
  ])('maps %s to %s', (code, expected) => {
    expect(classifySignInFailure(firebaseError(code))).toBe(expected);
  });

  it.each([new Error('boom'), 'text', null, undefined, { code: 42 }])('calls %p unknown', (error) => {
    expect(classifySignInFailure(error)).toBe('unknown');
  });
});
