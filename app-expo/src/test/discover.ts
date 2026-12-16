import { screen } from 'expo-router/testing-library';

/**
 * Discover has no heading in the design; its WOMAN / MAN switch is what marks it. Resolves once the
 * WOMAN tab is on screen.
 */
export function findDiscover() {
  return screen.findByRole('tab', { name: 'WOMAN' });
}
