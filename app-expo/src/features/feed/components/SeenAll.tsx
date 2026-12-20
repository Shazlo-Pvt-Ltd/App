import { Image, Pressable, StyleSheet, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text } from '../../../ui';

export interface SeenAllProps {
  onStartAgain: () => void;
  busy: boolean;
  /** Opens Filters for the collection on screen. */
  onChangeFilters: () => void;
  /**
   * Given when filters are on: the screen then says nothing new matches them and offers to clear
   * them first. Core cannot tell the app whether nothing matches or everything that does was
   * swiped, so the screen says both (decided 2026-12-20).
   */
  onClearFilters: (() => void) | null;
}

const BACK_PHOTO = require('../../../../assets/design/welcome/01.jpg') as number;
const FRONT_PHOTO = require('../../../../assets/design/welcome/02.jpg') as number;

/**
 * The design screen "SeenAll", and the same screen when filters are on (no design of its own).
 * The two tilted photos are the design's own; the screen uses Welcome's, since its pictures are
 * demo items.
 */
export function SeenAll({ onStartAgain, busy, onChangeFilters, onClearFilters }: SeenAllProps) {
  const { t } = useTranslation();
  return (
    <View style={styles.root}>
      <View style={styles.photos} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Image source={BACK_PHOTO} style={[styles.photo, styles.back]} />
        <Image source={FRONT_PHOTO} style={[styles.photo, styles.front]} />
      </View>
      <Text variant="body" accessibilityRole="header" style={styles.title}>
        {onClearFilters ? t('deck.noMatchTitle') : t('deck.seenAllTitle')}
      </Text>
      <Text variant="bodyLarge" color="textSecondary" style={styles.body}>
        {onClearFilters ? t('deck.noMatchBody') : t('deck.seenAllBody')}
      </Text>
      <View style={styles.button}>
        {onClearFilters ? (
          <Button label={t('deck.clearFilters')} size="large" onPress={onClearFilters} />
        ) : (
          <Button label={t('deck.startAgain')} size="large" onPress={onStartAgain} busy={busy} />
        )}
      </View>
      <TextLink label={t('deck.changeFilters')} onPress={onChangeFilters} />
      {onClearFilters ? <TextLink label={t('deck.startAgain')} onPress={onStartAgain} busy={busy} /> : null}
    </View>
  );
}

function TextLink({ label, onPress, busy = false }: { label: string; onPress: () => void; busy?: boolean }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={onPress}
      style={styles.link}
    >
      <Text variant="bodyLarge" style={[styles.linkText, busy && styles.linkBusy]}>
        {label}
      </Text>
    </Pressable>
  );
}

// As in the screen: centred, padded 0 36, 12 between; the photos 120 by 150 with 14 below; the
// button 16 below the text; "Change filters" a 15/500 underlined link, 44 high.
const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, paddingHorizontal: 36 },
  photos: { width: 120, height: 150, marginBottom: 14 },
  photo: { position: 'absolute', borderRadius: 14 },
  back: { left: 0, top: 10, width: 90, height: 124, opacity: 0.55, transform: [{ rotate: '-10deg' }] },
  front: {
    right: 0,
    top: 0,
    width: 96,
    height: 132,
    transform: [{ rotate: '7deg' }],
    shadowColor: '#111111',
    shadowOpacity: 0.18,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 8 },
    elevation: 4,
  },
  title: { fontFamily: fontFamily.bold, fontSize: 26, lineHeight: 31, letterSpacing: -0.5, textAlign: 'center' },
  body: { textAlign: 'center', lineHeight: 21.75, color: colors.textSecondary },
  button: { alignSelf: 'stretch', marginTop: 16 },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { fontFamily: fontFamily.medium, fontSize: 15, textDecorationLine: 'underline' },
  linkBusy: { opacity: 0.5 },
});
