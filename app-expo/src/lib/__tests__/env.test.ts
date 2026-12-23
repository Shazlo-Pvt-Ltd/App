import { parseEnv } from '../env';

describe('parseEnv', () => {
  it('builds the GraphQL endpoint from the origin', () => {
    expect(parseEnv({ variant: 'production', apiUrl: 'https://api.shazlo.store/' }, '4.0.0')).toEqual({
      variant: 'production',
      apiUrl: 'https://api.shazlo.store',
      graphqlUrl: 'https://api.shazlo.store/graphql',
      appVersion: '4.0.0',
      sentryDsn: null,
      googleWebClientId: null,
      persistedQueries: true,
      features: { mysteryCoins: false },
    });
  });

  it('sends query ids everywhere but development, whose Core does not have the list (ADR 0011)', () => {
    const persisted = (variant: string) => parseEnv({ variant, apiUrl: 'https://x.test' }, '1').persistedQueries;
    expect(persisted('production')).toBe(true);
    expect(persisted('preview')).toBe(true);
    expect(persisted('development')).toBe(false);
  });

  it('reads features.mysteryCoins', () => {
    const base = { variant: 'production', apiUrl: 'https://api.shazlo.store' };
    expect(parseEnv({ ...base, features: { mysteryCoins: true } }, '1').features).toEqual({ mysteryCoins: true });
    expect(parseEnv({ ...base, features: { mysteryCoins: false } }, '1').features).toEqual({ mysteryCoins: false });
    // A build whose config has no features turns them all off.
    expect(parseEnv(base, '1').features).toEqual({ mysteryCoins: false });
  });

  it.each([{}, { mysteryCoins: null }, { mysteryCoins: 'true' }, { mysteryCoins: 1 }, 'on', true])(
    'refuses a non-boolean mysteryCoins (features %p)',
    (features) => {
      // A null in the config reaches the app as {}: that must stop the app, not turn coins off.
      const base = { variant: 'production', apiUrl: 'https://api.shazlo.store' };
      expect(() => parseEnv({ ...base, features }, '1')).toThrow('Invalid features in app config');
    },
  );

  it('accepts a Google OAuth web client id and refuses anything else', () => {
    const base = { variant: 'production', apiUrl: 'https://api.shazlo.store' };
    const id = '123-abc.apps.googleusercontent.com';
    expect(parseEnv({ ...base, googleWebClientId: id }, '1').googleWebClientId).toBe(id);
    expect(() => parseEnv({ ...base, googleWebClientId: 'not-a-client-id' }, '1')).toThrow('Invalid googleWebClientId');
  });

  it('accepts an https Sentry DSN and refuses anything else', () => {
    const base = { variant: 'production', apiUrl: 'https://api.shazlo.store' };
    expect(parseEnv({ ...base, sentryDsn: 'https://k@o1.ingest.sentry.io/1' }, '1').sentryDsn).toBe(
      'https://k@o1.ingest.sentry.io/1',
    );
    expect(() => parseEnv({ ...base, sentryDsn: 'not-a-dsn' }, '1')).toThrow('Invalid sentryDsn');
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

describe("Core's address in a development build", () => {
  const dev = { variant: 'development', devCorePort: 8010 };

  it("uses the laptop address the app loaded its code from, with Core's port, when none is set", () => {
    // So a new Wi-Fi network needs no setting: Metro's address is the laptop's address on it.
    const result = parseEnv(dev, '1', '10.249.85.144:8081');
    expect(result.apiUrl).toBe('http://10.249.85.144:8010');
    expect(result.graphqlUrl).toBe('http://10.249.85.144:8010/graphql');
  });

  it('lets an address that is set win', () => {
    expect(parseEnv({ ...dev, apiUrl: 'http://192.168.1.5:9000' }, '1', '10.249.85.144:8081').apiUrl).toBe(
      'http://192.168.1.5:9000',
    );
  });

  it('says what to do when there is neither an address nor a Metro address', () => {
    expect(() => parseEnv(dev, '1', undefined)).toThrow('SHAZLO_API_URL');
  });

  it.each([0, 70000, 'abc', undefined])('refuses Core port %p', (devCorePort) => {
    expect(() => parseEnv({ variant: 'development', devCorePort }, '1', '10.0.0.2:8081')).toThrow('Core port');
  });

  it.each(['preview', 'production'])('never guesses an address for a %s build', (variant) => {
    expect(() => parseEnv({ variant, devCorePort: 8010 }, '1', '10.249.85.144:8081')).toThrow('apiUrl');
  });
});
