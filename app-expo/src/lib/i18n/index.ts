/**
 * Every user-facing string goes through a key here, so adding Hindi or Gujarati later means
 * adding a resource file, not editing screens. English is the only language in the MVP.
 */
import { getLocales } from 'expo-localization';
import { createInstance, type i18n as I18n } from 'i18next';
import { initReactI18next } from 'react-i18next';

import en from './en.json';

export const SUPPORTED_LANGUAGES = ['en'] as const;

/** The app's own instance, so nothing else that imports i18next can change it. */
const instance: I18n = createInstance();

export function initI18n(): I18n {
  if (instance.isInitialized) return instance;
  const deviceLanguage = getLocales()[0]?.languageCode ?? 'en';
  void instance.use(initReactI18next).init({
    resources: { en: { translation: en } },
    lng: (SUPPORTED_LANGUAGES as readonly string[]).includes(deviceLanguage) ? deviceLanguage : 'en',
    fallbackLng: 'en',
    interpolation: { escapeValue: false },
  });
  return instance;
}

export { useTranslation } from 'react-i18next';
