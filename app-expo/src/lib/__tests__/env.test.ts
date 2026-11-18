import { parseEnv } from '../env';

describe('parseEnv', () => {
  it('builds the GraphQL endpoint from the origin', () => {
    expect(parseEnv({ variant: 'production', apiUrl: 'https://api.shazlo.store/' }, '4.0.0')).toEqual({
      variant: 'production',
      apiUrl: 'https://api.shazlo.store',
      graphqlUrl: 'https://api.shazlo.store/graphql',
      appVersion: '4.0.0',
    });
  });

  it('allows plain http only in development', () => {
    expect(parseEnv({ variant: 'development', apiUrl: 'http://localhost:8000' }, '4.0.0').graphqlUrl).toBe(
      'http://localhost:8000/graphql',
    );
    expect(() => parseEnv({ variant: 'preview', apiUrl: 'http://staging.example' }, '4.0.0')).toThrow(
      'The preview build must use https',
    );
  });

  it('refuses an unknown variant or a missing URL', () => {
    expect(() => parseEnv({ variant: 'qa', apiUrl: 'https://x.test' }, '1')).toThrow('Invalid build variant');
    expect(() => parseEnv({ variant: 'production' }, '1')).toThrow('Missing or invalid apiUrl');
  });
});
