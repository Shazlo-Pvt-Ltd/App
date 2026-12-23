import { logger, scrub, setLogSink, type LogContext } from '../logger';

describe('scrub', () => {
  it('redacts personal and secret fields at any depth', () => {
    expect(
      scrub({
        orderId: 'o1',
        authorization: 'Bearer abc',
        customer: { firstName: 'Riya', phone: '+919800000000', email: 'r@x.in' },
        address: { line1: '12 Road' },
        lines: [{ variantId: 'v1', idToken: 't' }],
      }),
    ).toEqual({
      orderId: 'o1',
      authorization: '[redacted]',
      customer: { firstName: '[redacted]', phone: '[redacted]', email: '[redacted]' },
      address: '[redacted]',
      lines: [{ variantId: 'v1', idToken: '[redacted]' }],
    });
  });
});

describe('scrub keeps operational fields readable', () => {
  it('does not redact fields that merely contain a sensitive word', () => {
    expect(scrub({ operationName: 'Cart', idempotencyKey: 'k1', variantId: 'v1', status: 'PLACED' })).toEqual({
      operationName: 'Cart',
      idempotencyKey: 'k1',
      variantId: 'v1',
      status: 'PLACED',
    });
  });

  it('redacts the personal fields Core and the app use', () => {
    expect(
      scrub({ recipientName: 'R', deliveryAddress: 'x', line1: 'x', landmark: 'x', pushToken: 't', username: 'u' }),
    ).toEqual({
      recipientName: '[redacted]',
      deliveryAddress: '[redacted]',
      line1: '[redacted]',
      landmark: '[redacted]',
      pushToken: '[redacted]',
      username: '[redacted]',
    });
  });
});

describe('logger', () => {
  afterEach(() => setLogSink(undefined));

  it('passes only scrubbed context to the sink', () => {
    const entries: [string, string, LogContext][] = [];
    setLogSink((level, message, context) => entries.push([level, message, context]));
    logger.warn('Database key lost', { reason: 'missing', dbKey: 'f'.repeat(64) });
    expect(entries).toEqual([['warn', 'Database key lost', { reason: 'missing', dbKey: '[redacted]' }]]);
  });

  it('sends nothing when no sink is installed', () => {
    setLogSink(undefined);
    expect(() => logger.error('x', { token: 't' })).not.toThrow();
  });
});

describe('scrub keeps closet invite tokens out of logs (P4b)', () => {
  it('blanks the token of an invite link in any text, a URL included', () => {
    expect(scrub({ url: 'https://www.shazlo.store/c/AbC_12-xyz', note: 'opened /c/tok123 from WhatsApp' })).toEqual({
      url: 'https://www.shazlo.store/c/[redacted]',
      note: 'opened /c/[redacted] from WhatsApp',
    });
    expect(scrub({ path: '/closets/c1/share' })).toEqual({ path: '/closets/c1/share' });
  });
});
