/** The few facts about an ID token that explain why Core accepts or refuses a sign-up. */
export interface IdTokenSummary {
  /** How the person signed in: "anonymous", "google.com", "password", "phone". */
  provider: string;
  emailVerified: boolean;
  /** Seconds since the person last actually signed in (Core allows a few minutes for sign-up). */
  signInAgeSeconds: number;
}

/**
 * Reads a token's payload for logging. It checks nothing: Core verifies the token. It returns only
 * the summary above, never the email, the name or the uid, so the result is safe to log.
 */
export function describeIdToken(token: string, nowSeconds: number): IdTokenSummary | null {
  const payload = token.split('.')[1];
  if (!payload) return null;
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims: unknown = JSON.parse(globalThis.atob(base64));
    if (typeof claims !== 'object' || claims === null) return null;
    const { auth_time: authTime, email_verified: emailVerified, firebase } = claims as Record<string, unknown>;
    const provider =
      typeof firebase === 'object' && firebase !== null
        ? (firebase as Record<string, unknown>).sign_in_provider
        : undefined;
    if (typeof provider !== 'string' || typeof authTime !== 'number') return null;
    return { provider, emailVerified: emailVerified === true, signInAgeSeconds: nowSeconds - authTime };
  } catch {
    return null;
  }
}
