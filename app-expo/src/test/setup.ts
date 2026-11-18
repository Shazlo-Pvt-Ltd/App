/**
 * Jest stand-ins for native modules that cannot load outside a device. Their real behaviour
 * is checked on a phone by the P0 spikes (4: encrypted storage, 9: upgrade over the live app).
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

jest.mock('react-native-mmkv', () => {
  const instances = new Map<string, Map<string, unknown>>();
  return {
    createMMKV: ({ id = 'mmkv.default' }: { id?: string } = {}) => {
      const values = instances.get(id) ?? new Map<string, unknown>();
      instances.set(id, values);
      return {
        id,
        set: (key: string, value: unknown) => values.set(key, value),
        getString: (key: string) => values.get(key) as string | undefined,
        getBoolean: (key: string) => values.get(key) as boolean | undefined,
        getAllKeys: () => [...values.keys()],
        remove: (key: string) => values.delete(key),
      };
    },
  };
});

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      version: '4.0.0',
      extra: { variant: 'development', apiUrl: 'http://localhost:8000', sentryDsn: null },
    },
  },
}));
