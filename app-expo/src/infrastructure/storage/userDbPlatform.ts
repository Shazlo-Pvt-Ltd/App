/** Binds userDb.ts to the device: expo-sqlite, expo-crypto and SecureStore. */
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytes } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { deleteDatabaseSync, openDatabaseSync } from 'expo-sqlite';

import type { Database, UserDbPlatform } from './userDb';

/** Keys never leave this device, including through backups or device transfer. */
const SECRET_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

export const expoUserDbPlatform: UserDbPlatform = {
  openDatabase: (fileName) => openDatabaseSync(fileName) as unknown as Database,
  deleteDatabase: (fileName) => {
    try {
      deleteDatabaseSync(fileName);
    } catch {
      // The file did not exist; nothing to delete.
    }
  },
  getSecret: (name) => SecureStore.getItemAsync(name, SECRET_OPTIONS),
  setSecret: (name, value) => SecureStore.setItemAsync(name, value, SECRET_OPTIONS),
  deleteSecret: (name) => SecureStore.deleteItemAsync(name, SECRET_OPTIONS),
  sha256Hex: (value) => digestStringAsync(CryptoDigestAlgorithm.SHA256, value),
  randomHex: (bytes) => toHex(getRandomBytes(bytes)),
};
