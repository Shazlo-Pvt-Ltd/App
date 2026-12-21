import { ScrollView, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { BottomSheet, Button, fontFamily, Icon, makeStyles, radii, Text, type IconName } from '../../../ui';
import { MysteryCoin } from './MysteryCoin';

export interface MysteryCoinsSheetProps {
  visible: boolean;
  /** Got it, a tap on the scrim and Android's Back. */
  onClose: () => void;
}

interface Tile {
  icon: IconName;
  title: string;
  body: string;
}

/**
 * The Mystery coins sheet (S-15), opened by the coins pill on the Discover top bar while the build's
 * mysteryCoins flag is on. Core has no coins yet (core-asks P3 #10), so the sheet is the design's
 * static copy: what coins will be earned for, marked COMING SOON. Guests and customers see the same
 * sheet.
 */
export function MysteryCoinsSheet({ visible, onClose }: MysteryCoinsSheetProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const tiles: Tile[] = [
    { icon: 'heart', title: t('coins.swipeTitle'), body: t('coins.swipeBody') },
    { icon: 'bookmark', title: t('coins.closetsTitle'), body: t('coins.closetsBody') },
  ];
  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel={t('coins.title')} testID="mystery-coins-sheet">
      {/* It fits any phone at the normal font size; a large font scrolls instead of being cut. */}
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} bounces={false}>
        <View style={styles.halo} testID="mystery-coins-halo">
          <MysteryCoin />
        </View>
        <View style={styles.chip} testID="mystery-coins-chip">
          <Text variant="fine" color="soonChipText" style={styles.chipText}>
            {t('coins.comingSoon')}
          </Text>
        </View>
        <Text variant="headlineSmall" accessibilityRole="header" style={styles.title}>
          {t('coins.title')}
        </Text>
        <Text variant="body" color="textSecondary" style={styles.body}>
          {t('coins.body')}
        </Text>
        <View style={styles.tiles}>
          {tiles.map((tile) => (
            <View key={tile.icon} style={styles.tile} testID={`mystery-coins-tile-${tile.icon}`}>
              <View style={styles.tileIcon}>
                <Icon name={tile.icon} size={TILE_ICON_DP} color="textPrimary" />
              </View>
              <Text variant="strong" style={styles.tileTitle}>
                {tile.title}
              </Text>
              <Text variant="fine" color="textTertiary" style={styles.tileBody}>
                {tile.body}
              </Text>
            </View>
          ))}
        </View>
        <Button label={t('coins.gotIt')} size="large" onPress={onClose} style={styles.gotIt} />
      </ScrollView>
    </BottomSheet>
  );
}

const HALO_DP = 120;
const TILE_ICON_DP = 22;

// As in S-15, from the sheet's top: the grabber ends at 15, then the 120 halo 21 below it, the 118x22
// COMING SOON chip 13 below that, the title 15 below, the body 10 below (300 wide at most), the two
// 104 tiles 17 below and 10 apart, and Got it 20 below them. The sheet ends 34 under Got it, plus the
// bottom safe area the sheet adds. In a tile, the 22 icon is 16 from the top, the title starts at 44
// and the subtitle at 66; the subtitle wraps in 126.
const useStyles = makeStyles((c) => ({
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingTop: 21, paddingHorizontal: 24, paddingBottom: 34 },
  halo: {
    alignSelf: 'center',
    width: HALO_DP,
    height: HALO_DP,
    borderRadius: HALO_DP / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.viewerSoft,
  },
  chip: {
    alignSelf: 'center',
    minWidth: 118,
    minHeight: 22,
    marginTop: 13,
    paddingHorizontal: 10,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.soonChip,
  },
  chipText: { fontFamily: fontFamily.semibold, letterSpacing: 0.4, lineHeight: 14.4, textAlign: 'center' },
  title: { marginTop: 15, letterSpacing: -0.5, textAlign: 'center' },
  body: { alignSelf: 'center', maxWidth: 300, marginTop: 10, lineHeight: 22.5, textAlign: 'center' },
  tiles: { flexDirection: 'row', gap: 10, marginTop: 17 },
  tile: {
    flex: 1,
    minHeight: 104,
    paddingTop: 16,
    paddingBottom: 6,
    paddingHorizontal: 20,
    alignItems: 'center',
    borderRadius: radii.lg,
    backgroundColor: c.tile,
  },
  tileIcon: { width: TILE_ICON_DP, height: TILE_ICON_DP, alignItems: 'center', justifyContent: 'center' },
  tileTitle: { marginTop: 6, lineHeight: 18, textAlign: 'center' },
  tileBody: { marginTop: 4, textAlign: 'center' },
  gotIt: { marginTop: 20 },
}));
