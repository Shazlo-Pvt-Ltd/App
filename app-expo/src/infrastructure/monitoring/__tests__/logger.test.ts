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
