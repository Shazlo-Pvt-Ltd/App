import { AppError, type ErrorKind } from '../../infrastructure/graphql/errors';
import {
  classifyDeleteError,
  classifyReauthFailure,
  deletedIdentityReason,
  IdentityDeletedError,
  isDeletedIdentityError,
  type DeleteErrorClass,
  type ReauthFailure,
} from '../deleteAccountFailure';

const firebaseError = (code: string) => Object.assign(new Error(code), { code });

const coreError = (code: string, extra: Record<string, unknown> = {}) =>
  new AppError({ kind: 'core', code, message: code, extra });

const ofKind = (kind: ErrorKind, code: string) => new AppError({ kind, code, message: code });

describe('isDeletedIdentityError', () => {
  it.each(['revoked', 'account_deleted'])('reads unauthenticated %s as a deleted identity', (reason) => {
    expect(isDeletedIdentityError(coreError('unauthenticated', { reason }))).toBe(true);
    expect(deletedIdentityReason(coreError('unauthenticated', { reason }))).toBe(reason);
  });

  it.each([
    ['unauthenticated, expired', coreError('unauthenticated', { reason: 'expired' })],
    ['unauthenticated, no_account', coreError('unauthenticated', { reason: 'no_account' })],
    ['unauthenticated with no reason', coreError('unauthenticated')],
    ['another code with a revoked reason', coreError('validation_error', { reason: 'revoked' })],
    ['a network failure', ofKind('network', 'network')],
    ['a Firebase error', firebaseError('auth/user-not-found')],
    ['a plain error', new Error('boom')],
  ])('does not read %s as one', (_name, error) => {
    expect(isDeletedIdentityError(error)).toBe(false);
    expect(deletedIdentityReason(error)).toBeNull();
  });
});

describe('IdentityDeletedError', () => {
  it('is an Error that can be recognised', () => {
    const error = new IdentityDeletedError();
    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(IdentityDeletedError);
    expect(error.name).toBe('IdentityDeletedError');
  });
});

describe('classifyReauthFailure', () => {
  it.each<[string, ReauthFailure]>([
    ['auth/wrong-password', 'wrong_password'],
    ['auth/invalid-credential', 'wrong_password'],
    ['auth/invalid-login-credentials', 'wrong_password'],
    ['auth/user-mismatch', 'wrong_account'],
    ['auth/too-many-requests', 'too_many_attempts'],
    ['auth/network-request-failed', 'offline'],
    // Core's sweep may already have removed the Firebase user of an account deleted earlier.
    ['auth/user-not-found', 'identity_gone'],
    ['auth/user-token-expired', 'identity_gone'],
    ['auth/user-disabled', 'identity_gone'],
    ['auth/internal-error', 'unknown'],
  ])('maps %s to %s', (code, expected) => {
    expect(classifyReauthFailure(firebaseError(code))).toBe(expected);
  });

  it.each([new Error('boom'), 'text', null, undefined, { code: 42 }])('calls %p unknown', (error) => {
    expect(classifyReauthFailure(error)).toBe('unknown');
  });
});

describe('classifyDeleteError', () => {
  it.each<[string, AppError, DeleteErrorClass]>([
    ['sign_in_stale', coreError('sign_in_stale'), 'sign_in_stale'],
    ['rate_limited', coreError('rate_limited', { retry_after: 60 }), 'rate_limited'],
    // The strict principal could not read the revocation store: nothing ran.
    ['service_unavailable', coreError('service_unavailable'), 'unavailable'],
    // An earlier call committed: the old token is under the revocation floor.
    ['unauthenticated, revoked', coreError('unauthenticated', { reason: 'revoked' }), 'already_deleted'],
    [
      'unauthenticated, account_deleted',
      coreError('unauthenticated', { reason: 'account_deleted' }),
      'already_deleted',
    ],
    // Any other Core refusal is sent before anything changed.
    ['unauthenticated, expired', coreError('unauthenticated', { reason: 'expired' }), 'refused'],
    ['validation_error', coreError('validation_error'), 'refused'],
    // Nothing was sent.
    ['a local refusal', ofKind('local', 'identity_changed'), 'refused'],
    // These can all come after Core committed.
    ['a network failure', ofKind('network', 'network'), 'unknown_outcome'],
    ['a server failure', ofKind('server', 'http_502'), 'unknown_outcome'],
    ['a masked unexpected error', ofKind('unexpected', 'unexpected'), 'unknown_outcome'],
  ])('reads %s as %s', (_name, error, expected) => {
    expect(classifyDeleteError(error)).toBe(expected);
  });

  it('reads the retryable codes before the kind, wherever they come from', () => {
    const behindAProxy = new AppError({ kind: 'core', code: 'service_unavailable', message: 'x', statusCode: 503 });
    expect(classifyDeleteError(behindAProxy)).toBe('unavailable');
  });

  it('reads an error it cannot decode as an unknown outcome', () => {
    expect(classifyDeleteError(new Error('socket closed'))).toBe('unknown_outcome');
  });
});
