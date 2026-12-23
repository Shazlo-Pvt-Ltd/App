import { describeIdToken } from '../tokenClaims';

/** A token with the given payload. The signature part is irrelevant: nothing here verifies it. */
function tokenWith(payload: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'RS256' })}.${encode(payload)}.signature`;
}

const NOW_SECONDS = 1_800_000_000;

describe('describeIdToken', () => {
  it('reads the provider, whether the email is verified, and how old the sign-in is', () => {
    const token = tokenWith({
      auth_time: NOW_SECONDS - 42,
      email: 'riya@example.com',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    });
    expect(describeIdToken(token, NOW_SECONDS)).toEqual({
      provider: 'google.com',
      emailVerified: true,
      signInAgeSeconds: 42,
    });
  });

  it('never includes the email address or any other claim', () => {
    const token = tokenWith({
      sub: 'uid-123',
      email: 'riya@example.com',
      name: 'Riya Shah',
      auth_time: NOW_SECONDS,
      firebase: { sign_in_provider: 'anonymous' },
    });
    expect(JSON.stringify(describeIdToken(token, NOW_SECONDS))).not.toMatch(/riya|uid-123/i);
  });

  it('says an anonymous token has no verified email', () => {
    const token = tokenWith({ auth_time: NOW_SECONDS - 5, firebase: { sign_in_provider: 'anonymous' } });
    expect(describeIdToken(token, NOW_SECONDS)).toEqual({
      provider: 'anonymous',
      emailVerified: false,
      signInAgeSeconds: 5,
    });
  });

  it.each(['', 'not-a-token', 'a.b.c', 'a..c'])('returns null for %p', (token) => {
    expect(describeIdToken(token, NOW_SECONDS)).toBeNull();
  });
});
