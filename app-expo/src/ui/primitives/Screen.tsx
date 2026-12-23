import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { makeStyles } from '../theme';
import { spacing } from '../tokens';

export interface ScreenProps {
  children: ReactNode;
  /** Scrollable content (forms, lists of fixed size). Feeds and long lists use their own virtualised list. */
  scroll?: boolean;
}

/** The root of every screen: safe areas (Android is edge-to-edge) and the page background. */
export function Screen({ children, scroll = false }: ScreenProps) {
  const styles = useStyles();
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      {scroll ? (
        <ScrollView contentContainerStyle={styles.content}>{children}</ScrollView>
      ) : (
        <View style={styles.content}>{children}</View>
      )}
    </SafeAreaView>
  );
}

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  content: { flexGrow: 1, padding: spacing.lg },
}));
