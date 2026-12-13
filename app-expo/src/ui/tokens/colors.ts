/**
 * Semantic colour tokens. Values come from the live app's palette (navy #323278, gold #C6A664);
 * components use the semantic names, never raw hex, so a later refresh (decision U9) or a dark
 * theme changes only this file.
 */
export const colors = {
  brand: '#323278',
  accent: '#C6A664',
  accentSoft: '#F5E3B3',
  background: '#FFFFFF',
  /** The dark welcome screen. */
  backgroundInverse: '#000000',
  surface: '#F7F5F0',
  border: '#E0E0E0',
  textPrimary: '#1E1E2E',
  textSecondary: '#5C5C70',
  textOnBrand: '#FFFFFF',
  danger: '#C62828',
  success: '#2E7D32',
} as const;

export type ColorToken = keyof typeof colors;
