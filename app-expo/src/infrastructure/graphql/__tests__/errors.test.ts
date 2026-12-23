import { AppError, decodeGraphQLErrors, decodeServerResponse, identityChangedError, networkError } from '../errors';

describe('decodeGraphQLErrors', () => {
  it('reads the code from extensions.code and details from extensions.extra', () => {
    const error = decodeGraphQLErrors([
      {
        message: 'Out of stock',
        extensions: { code: 'stock_unavailable', extra: { lines: [{ variantId: 'v1', wanted: 2, available: 1 }] } },
      },
    ]);
    expect(error.kind).toBe('core');
    expect(error.code).toBe('stock_unavailable');
    expect(error.extra.lines).toEqual([{ variantId: 'v1', wanted: 2, available: 1 }]);
    expect(error.isKnown()).toBe(true);
  });

  it('exposes the unauthenticated reason from extra.reason', () => {
    const error = decodeGraphQLErrors([
      { message: 'No', extensions: { code: 'unauthenticated', extra: { reason: 'expired' } } },
    ]);
    expect(error.authReason).toBe('expired');
  });

  it('reads retry_after from extra, not from extensions directly, and converts it to milliseconds', () => {
    const wrongPlace = decodeGraphQLErrors([
      { message: 'Slow down', extensions: { code: 'rate_limited', retry_after: 9 } },
    ]);
    const rightPlace = decodeGraphQLErrors([
      { message: 'Slow down', extensions: { code: 'rate_limited', extra: { retry_after: 3 } } },
    ]);
    expect(wrongPlace.retryAfterMs).toBeUndefined();
    expect(rightPlace.retryAfterMs).toBe(3000);
  });

  it('treats an error with no code (masked server bug) as unexpected and not retryable', () => {
    const error = decodeGraphQLErrors([{ message: 'Unexpected error' }]);
    expect(error.kind).toBe('unexpected');
    expect(error.retryable).toBe(false);
  });

  it('keeps an unknown code instead of dropping it', () => {
    const error = decodeGraphQLErrors([{ message: 'x', extensions: { code: 'brand_new_code' } }]);
    expect(error.code).toBe('brand_new_code');
    expect(error.isKnown()).toBe(false);
  });

  it('knows the closet and return codes', () => {
    for (const code of ['return_not_allowed', 'not_owner', 'closet_read_only', 'closet_limit']) {
      expect(decodeGraphQLErrors([{ message: 'm', extensions: { code } }]).isKnown()).toBe(true);
    }
    expect(new AppError({ kind: 'core', code: 'return_not_allowed', message: 'm' }).isKnown()).toBe(true);
  });
});

describe('retryable', () => {
  it.each([
    ['rate_limited', true],
    ['service_unavailable', true],
    ['stock_unavailable', false],
    ['validation_error', false],
    ['unauthenticated', false],
  ])('a core %s error is retryable: %s', (code, expected) => {
    expect(decodeGraphQLErrors([{ message: 'm', extensions: { code } }]).retryable).toBe(expected);
  });

  it('a network failure is retryable', () => {
    expect(networkError(new Error('Network request failed')).retryable).toBe(true);
  });

  it('a locally refused request is never retryable', () => {
    expect(identityChangedError().retryable).toBe(false);
  });
});

describe('decodeServerResponse', () => {
  it('decodes GraphQL errors sent with a non-2xx status', () => {
    const body = JSON.stringify({
      errors: [{ message: 'Join first', extensions: { code: 'signup_required', extra: {} } }],
    });
    const error = decodeServerResponse(400, body);
    expect(error.kind).toBe('core');
    expect(error.code).toBe('signup_required');
    expect(error.statusCode).toBe(400);
  });

  it('treats a 5xx with no GraphQL body as a retryable server error', () => {
    const error = decodeServerResponse(502, '<html>Bad gateway</html>');
    expect(error.kind).toBe('server');
    expect(error.code).toBe('http_502');
    expect(error.retryable).toBe(true);
  });

  it('treats a 4xx with no GraphQL body as not retryable', () => {
    expect(decodeServerResponse(413, 'too large').retryable).toBe(false);
  });

  it('returns AppError instances', () => {
    expect(decodeServerResponse(500, '')).toBeInstanceOf(AppError);
  });
});
