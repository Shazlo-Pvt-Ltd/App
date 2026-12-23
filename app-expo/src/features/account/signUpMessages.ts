import type { SignUpFailure } from '../../session/signUpFailure';

/** The string key for each sign-up failure, shared by the sign-up and verify-email screens. */
export const SIGN_UP_FAILURE_KEYS: Record<SignUpFailure, string> = {
  email_in_use: 'signUp.errors.emailInUse',
  weak_password: 'signUp.errors.weakPassword',
  invalid_email: 'signUp.errors.invalidEmail',
  too_many_attempts: 'signUp.errors.tooManyAttempts',
  offline: 'signUp.errors.offline',
  account_exists: 'signUp.errors.accountExists',
  consent_required: 'signUp.errors.consentRequired',
  too_young: 'signUp.errors.tooYoung',
  invalid_age: 'signUp.errors.invalidAge',
  consent_outdated: 'signUp.errors.consentOutdated',
  unknown: 'signUp.errors.unknown',
};

/** The published Terms and Privacy Policy pages (the website is where they live today). */
export const TERMS_URL = 'https://shazlo.store/terms';
export const PRIVACY_URL = 'https://shazlo.store/privacy';
