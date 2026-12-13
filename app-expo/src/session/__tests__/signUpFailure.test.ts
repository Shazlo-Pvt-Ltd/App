import { AppError } from '../../infrastructure/graphql/errors';
import { classifySignUpFailure, type SignUpFailure } from '../signUpFailure';

const firebaseError = (code: string) => Object.assign(new Error(code), { code });
const coreError = (code: string) => new AppError({ kind: 'core', code, message: code });

describe('classifySignUpFailure', () => {
  it.each<[unknown, SignUpFailure]>([
    [firebaseError('auth/email-already-in-use'), 'email_in_use'],
    [firebaseError('auth/weak-password'), 'weak_password'],
    [firebaseError('auth/invalid-email'), 'invalid_email'],
    [firebaseError('auth/too-many-requests'), 'too_many_attempts'],
    [firebaseError('auth/network-request-failed'), 'offline'],
    [firebaseError('auth/operation-not-allowed'), 'unknown'],
    [coreError('account_exists'), 'account_exists'],
    // Core's own codes when another account already holds the email or the phone number.
    [coreError('email_taken'), 'account_exists'],
    [coreError('phone_taken'), 'account_exists'],
    [coreError('consent_required'), 'consent_required'],
    [coreError('something_else'), 'unknown'],
    [new AppError({ kind: 'network', code: 'network', message: 'Network request failed' }), 'offline'],
    [new AppError({ kind: 'server', code: 'server', message: '502', statusCode: 502 }), 'unknown'],
  ])('maps %p to %s', (error, expected) => {
    expect(classifySignUpFailure(error)).toBe(expected);
  });
});
