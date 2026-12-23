import { requireOptionalNativeModule } from 'expo';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

/**
 * The gradient module is native: a development build made before it was added does not have it.
 * Then the first colour is drawn flat instead of failing, until the next build.
 */
const NATIVE_GRADIENT_AVAILABLE = requireOptionalNativeModule('ExpoLinearGradient') !== null;

export interface GradientProps {
  /** Two or more colours, from `start` to `end`. */
  colors: readonly [string, string, ...string[]];
  /** Where the colours sit along the line (0 to 1), one per colour. */
  locations?: readonly [number, number, ...number[]];
  /** Points from 0 to 1. The default runs top to bottom. */
  start?: { x: number; y: number };
  end?: { x: number; y: number };
  style?: StyleProp<ViewStyle>;
  /** `box-none` lets touches through to what is under the gradient, but not past its children. */
  pointerEvents?: ViewProps['pointerEvents'];
  children?: ReactNode;
}

// The prop keeps its name for callers; inside it is `stops`, so nothing here reads like the static palette.
export function Gradient({ colors: stops, locations, start, end, style, pointerEvents, children }: GradientProps) {
  if (!NATIVE_GRADIENT_AVAILABLE) {
    return (
      <View style={[{ backgroundColor: stops[0] }, style]} pointerEvents={pointerEvents}>
        {children}
      </View>
    );
  }
  return (
    <LinearGradient
      colors={stops}
      locations={locations}
      start={start}
      end={end}
      style={style}
      pointerEvents={pointerEvents}
    >
      {children}
    </LinearGradient>
  );
}

/** CSS `linear-gradient(135deg, …)`, as the screens' gold buttons use. */
export const DIAGONAL = { start: { x: 0, y: 0 }, end: { x: 1, y: 1 } } as const;
