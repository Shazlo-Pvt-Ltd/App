import { AppError } from '../../infrastructure/graphql/errors';
import { classifyBootFailure } from '../bootFailure';

describe('classifyBootFailure', () => {
  it('calls a Firebase network failure offline', () => {
    expect(classifyBootFailure(Object.assign(new Error('x'), { code: 'auth/network-request-failed' }))).toBe('offline');
  });

  it('does not call any other Firebase error offline', () => {
    expect(classifyBootFailure(Object.assign(new Error('x'), { code: 'auth/operation-not-allowed' }))).toBe(
      'service_unavailable',
    );
  });

  it('calls a request that never reached Core offline', () => {
    expect(
      classifyBootFailure(new AppError({ kind: 'network', code: 'network', message: 'Network request failed' })),
    ).toBe('offline');
  });

  it.each([
    new AppError({ kind: 'core', code: 'service_unavailable', message: 'down' }),
    new AppError({ kind: 'server', code: 'server', message: '502', statusCode: 502 }),
  ])('calls an answer from Core or its proxy unavailable', (error) => {
    expect(classifyBootFailure(error)).toBe('service_unavailable');
  });
});
