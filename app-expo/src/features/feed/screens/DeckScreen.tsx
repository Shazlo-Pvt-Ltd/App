import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { useSessionState } from '../../../session/SessionProvider';
import { colors, Gradient, Text } from '../../../ui';
import { DiscoverHeader, type Collection } from '../components/DiscoverHeader';

export interface DeckScreenProps {
  onProfile: () => void;
  onJoin: () => void;
}

/** The screen's height in the design, to place its background stops (0, 110, 240, 360 and 480 px). */
const DESIGN_HEIGHT = 844;

/**
 * Discover. The header and background follow the design screens (Discover, GuestDiscover); the swipe
 * deck under them is built in P2, so a plain card holds its place.
 */
export function DeckScreen({ onProfile, onJoin }: DeckScreenProps) {
  const { t } = useTranslation();
  const session = useSessionState();
  // Chosen here until the deck exists; P2 makes it choose the feed.
  const [collection, setCollection] = useState<Collection>('woman');
  return (
    <Gradient
      colors={['#5F5770', '#9C94AC', '#D8D3E0', '#F4F2F7', colors.background]}
      locations={[0, 110 / DESIGN_HEIGHT, 240 / DESIGN_HEIGHT, 360 / DESIGN_HEIGHT, 480 / DESIGN_HEIGHT]}
      style={styles.root}
    >
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <DiscoverHeader
          isCustomer={session.status === 'customer'}
          collection={collection}
          onCollection={setCollection}
          onProfile={onProfile}
          onJoin={onJoin}
        />
        <View style={styles.deckArea}>
          <View style={styles.card}>
            <Text variant="title" accessibilityRole="header">
              {t('screens.deck')}
            </Text>
            <Text variant="body" color="textSecondary" style={styles.centered}>
              {t('discover.deckComing')}
            </Text>
          </View>
        </View>
      </SafeAreaView>
    </Gradient>
  );
}

// The deck area as in the screen: padded 0 16 under the header, the card with 22 corners.
const styles = StyleSheet.create({
  root: { flex: 1 },
  deckArea: { flex: 1, paddingHorizontal: 16, paddingTop: 52, paddingBottom: 16 },
  card: {
    flex: 1,
    borderRadius: 22,
    backgroundColor: colors.cardPlaceholder,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 24,
  },
  centered: { textAlign: 'center' },
});
