import { StyleSheet } from 'react-native';

import { darkColors, lightColors, type ThemeColors } from '../tokens';
import { useScheme } from './hooks';

type NamedStyles = Parameters<typeof StyleSheet.create>[0];

/**
 * A themed StyleSheet. Both sheets (light and dark) are built once, when the module loads, so `build`
 * must be pure. The returned hook gives the active scheme's sheet: the same object on every render of
 * a scheme, so memoised children and FlashList cells do not churn.
 *
 * ```ts
 * const useStyles = makeStyles((c) => ({ box: { backgroundColor: c.card } }));
 * function Box() { const styles = useStyles(); return <View style={styles.box} />; }
 * ```
 */
export function makeStyles<S extends NamedStyles>(build: (c: ThemeColors) => S): () => Readonly<S> {
  const sheets = {
    light: StyleSheet.create(build(lightColors)),
    dark: StyleSheet.create(build(darkColors)),
  };
  return function useStyles() {
    return sheets[useScheme()];
  };
}
