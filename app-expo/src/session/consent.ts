/**
 * The Terms of use and Privacy policy versions a person accepts at sign-up. Core publishes the current
 * ones in `publicConfig` and refuses `completeSignUp` with any other (`consent_outdated`).
 */
import type { ApolloClient } from '@apollo/client';

import { runConsentVersions, type ConsentVersions } from './api/publicConfig';

export type { ConsentVersions } from './api/publicConfig';

/** The last versions Core gave in this app run. The versions are the same for everyone, so any client's answer counts. */
let lastKnown: ConsentVersions | null = null;

/**
 * Network first: asks Core every time, so a sign-up sends the versions in force now. When Core cannot
 * be reached, the versions read earlier in this app run stand in; with none, the failure is passed on.
 */
export async function fetchConsentVersions(client: ApolloClient): Promise<ConsentVersions> {
  try {
    lastKnown = await runConsentVersions(client);
    return lastKnown;
  } catch (error) {
    if (lastKnown) return lastKnown;
    throw error;
  }
}
