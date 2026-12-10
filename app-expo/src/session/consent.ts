/**
 * The Terms and Privacy Policy versions a person accepts at sign-up (sent to Core's
 * `completeSignUp`, which stores them as free text).
 *
 * Hard-coded until Core publishes them in `publicConfig` (backend item B1, architecture section
 * 18). These are placeholders: they must be set to the real version of each published document
 * before release, and changed whenever either document changes.
 */
export const CONSENT_VERSIONS = { termsVersion: '1', privacyVersion: '1' } as const;
