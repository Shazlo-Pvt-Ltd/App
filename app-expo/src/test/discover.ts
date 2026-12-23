import { screen } from 'expo-router/testing-library';

/**
 * Discover has no heading in the design; its WOMEN / MEN switch is what marks it. Resolves once the
 * WOMEN tab is on screen.
 */
export function findDiscover() {
  return screen.findByRole('tab', { name: 'WOMEN' });
}
