import { render, screen } from '@testing-library/react-native';
import type { ComponentType } from 'react';
import { processColor } from 'react-native';

import { styleOf } from '../../../test/theme';
import type { GradientProps } from '../Gradient';

const STOPS = ['rgba(17, 17, 17, 0)', 'rgba(17, 17, 17, 0.55)', '#111111'] as const;
const LOCATIONS = [0, 0.4, 1] as const;

/** Loads Gradient afresh, with the native gradient module present or not. */
function loadGradient(native: boolean): ComponentType<GradientProps> {
  let Gradient: ComponentType<GradientProps> | undefined;
  jest.isolateModules(() => {
    // Under Jest the native module is present (jest-expo); without it, `expo` finds nothing.
    if (!native) {
      jest.doMock('expo', () => ({ ...jest.requireActual<object>('expo'), requireOptionalNativeModule: () => null }));
    }
    Gradient = (jest.requireActual('../Gradient') as { Gradient: ComponentType<GradientProps> }).Gradient;
  });
  jest.dontMock('expo');
  if (!Gradient) throw new Error('Gradient did not load');
  return Gradient;
}

describe('Gradient', () => {
  it('hands every stop and location to the native gradient', async () => {
    const Gradient = loadGradient(true);
    await render(<Gradient colors={STOPS} locations={LOCATIONS} style={{ height: 10 }} />);
    const [gradient] = screen.container.queryAll((node) => node.type === 'ViewManagerAdapter_ExpoLinearGradient');
    expect(gradient).toBeDefined();
    expect(screen.container.queryAll((node) => node.props.locations === LOCATIONS).length).toBeGreaterThan(0);
    // expo-linear-gradient hands the native view processed colours, one per stop, in order.
    expect(gradient?.props.colors).toEqual(STOPS.map((stop) => processColor(stop)));
  });

  it('draws the first stop flat when the native module is missing', async () => {
    const Gradient = loadGradient(false);
    await render(<Gradient colors={STOPS} style={{ height: 10 }} />);
    expect(screen.container.queryAll((node) => node.type === 'ViewManagerAdapter_ExpoLinearGradient')).toHaveLength(0);
    const [flat] = screen.container.queryAll((node) => node.type === 'View' && styleOf(node).height === 10);
    expect(flat).toBeDefined();
    expect(styleOf(flat!).backgroundColor).toBe(STOPS[0]);
  });
});
