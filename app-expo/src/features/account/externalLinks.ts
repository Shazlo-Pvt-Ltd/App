import { Linking } from 'react-native';

/** Where About us, Help and support and Profile send people. */
export const WEBSITE_URL = 'https://shazlo.store';
export const CONTACT_EMAIL = 'connect@shazlo.store';
/** The design's About us has an Instagram row; its address is not known yet, so the row stays hidden. */
export const INSTAGRAM_URL: string | null = null;

/** What a mail to the support address starts with. Both are optional. */
export interface MailPrefill {
  subject?: string;
  body?: string;
}

/**
 * A mail link to the support address, with the subject and body filled in when given. Until Core
 * has feedbackSubmit (core-asks P1 #5), Give your feedback (S-41) sends its feedback as one of these.
 */
export function contactMailUrl(prefill: MailPrefill = {}): string {
  const fields = (['subject', 'body'] as const)
    .filter((name) => prefill[name])
    .map((name) => `${name}=${encodeURIComponent(prefill[name] ?? '')}`);
  return fields.length > 0 ? `mailto:${CONTACT_EMAIL}?${fields.join('&')}` : `mailto:${CONTACT_EMAIL}`;
}

/**
 * Opens a web page or the mail app. A phone with nothing that can open it does nothing, and the
 * screen stays as it was.
 */
export function openExternal(url: string): void {
  void Linking.openURL(url).catch(() => undefined);
}

/**
 * Opens a mail link in the mail app and says whether one took it. A phone with no mail app answers
 * false, so the screen can say where to write instead. The link can hold what the person wrote, so
 * nothing here logs it.
 */
export async function openMail(url: string): Promise<boolean> {
  try {
    await Linking.openURL(url);
    return true;
  } catch {
    return false;
  }
}
