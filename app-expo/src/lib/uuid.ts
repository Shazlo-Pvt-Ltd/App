/** RFC 4122 v4 ids for request ids, swipe `clientEventId`s and checkout start keys. */
import { randomUUID } from 'expo-crypto';

export function newId(): string {
  return randomUUID();
}
