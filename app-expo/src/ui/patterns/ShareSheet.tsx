import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Linking, Pressable, Share, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { formatPaise } from '../../lib/money';
import { Icon, isIconName, type IconName, type IoniconName } from '../primitives/Icon';
import { makeStyles, useColors } from '../theme';
import { fontFamily } from '../tokens';
import { BottomSheet } from './BottomSheet';
import { photoUrls, priceLine, type CardProduct } from './productDisplay';

export interface ShareSheetProps {
  product: CardProduct;
  /** Core's web link to the product. */
  url: string;
  /** The size picked on the card, for the price shown. */
  pickedVariantId: string | null;
  visible: boolean;
  onClose: () => void;
}

/** A kit icon (Instagram, the chat bubble for Messages, More), or an Ionicons glyph the kit lacks. */
type TargetIcon = IconName | IoniconName;

const ICON_DP = 26;
const CLOSE_DP = 22;

/** Opens the app's own link; if the app is not there, Android's share sheet instead. */
async function openOrShare(appUrl: string, message: string): Promise<void> {
  try {
    await Linking.openURL(appUrl);
  } catch {
    await Share.share({ message });
  }
}

/**
 * Share (design screen "ShareProduct"): the piece with its price and link, then WhatsApp,
 * Instagram, Messages, Copy link and More, and the note on where the link leads.
 *
 * WhatsApp and Messages open those apps with the message written; Instagram takes no link from
 * another app, so it, Copy link (no clipboard module in this build, decided 2026-12-17) and More
 * open Android's share sheet, which has Instagram and Copy.
 */
export function ShareSheet({ product, url, pickedVariantId, visible, onClose }: ShareSheetProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const photo = photoUrls(product)[0];
  const price = priceLine(product, pickedVariantId);
  const message = t('share.message', { title: product.title, url });
  const encoded = encodeURIComponent(message);

  function run(action: () => Promise<unknown>): void {
    onClose();
    void action().catch(() => undefined);
  }

  const targets: { key: string; icon: TargetIcon; label: string; a11y: string; action: () => Promise<unknown> }[] = [
    {
      key: 'whatsapp',
      icon: 'logo-whatsapp',
      label: t('share.whatsapp'),
      a11y: t('share.whatsappLabel'),
      action: () => openOrShare(`whatsapp://send?text=${encoded}`, message),
    },
    {
      key: 'instagram',
      icon: 'insta',
      label: t('share.instagram'),
      a11y: t('share.instagramLabel'),
      action: () => Share.share({ message }),
    },
    {
      key: 'messages',
      icon: 'chat',
      label: t('share.messages'),
      a11y: t('share.messagesLabel'),
      action: () => openOrShare(`sms:?body=${encoded}`, message),
    },
    {
      key: 'copy',
      icon: 'copy-outline',
      label: t('share.copy'),
      a11y: t('share.copy'),
      action: () => Share.share({ message: url }),
    },
    {
      key: 'more',
      icon: 'more',
      label: t('share.more'),
      a11y: t('share.moreLabel'),
      action: () => Share.share({ message }),
    },
  ];

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel={t('share.dialog')} testID="share-sheet">
      <View style={styles.content}>
        <View style={styles.header}>
          <NativeText style={styles.title} accessibilityRole="header">
            {t('share.title')}
          </NativeText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('share.close')}
            onPress={onClose}
            style={styles.close}
          >
            <Ionicons name="close" size={CLOSE_DP} color={c.textPrimary} />
          </Pressable>
        </View>
        <View style={styles.piece}>
          {photo ? (
            <Image source={{ uri: photo }} contentFit="cover" style={styles.photo} accessibilityIgnoresInvertColors />
          ) : (
            <View style={styles.photo} />
          )}
          <View style={styles.pieceText}>
            <NativeText style={styles.pieceTitle} numberOfLines={1}>
              {product.title}
            </NativeText>
            <View style={styles.prices}>
              <NativeText style={styles.price}>{formatPaise(price.pricePaise)}</NativeText>
              {price.mrpPaise ? (
                <>
                  <NativeText style={styles.mrp}>{formatPaise(price.mrpPaise)}</NativeText>
                  {price.discountPercent != null ? (
                    <NativeText style={styles.off}>
                      {t('card.percentOff', { percent: price.discountPercent })}
                    </NativeText>
                  ) : null}
                </>
              ) : null}
            </View>
            <NativeText style={styles.link} numberOfLines={1}>
              {url.replace(/^https?:\/\/(www\.)?/, '')}
            </NativeText>
          </View>
        </View>
        <View style={styles.targets}>
          {targets.map((target) => (
            <Pressable
              key={target.key}
              accessibilityRole="button"
              accessibilityLabel={target.a11y}
              onPress={() => run(target.action)}
              style={styles.target}
            >
              <View style={styles.tile}>
                {isIconName(target.icon) ? (
                  <Icon name={target.icon} size={ICON_DP} />
                ) : (
                  <Ionicons name={target.icon} size={ICON_DP} color={c.textPrimary} />
                )}
              </View>
              <NativeText style={styles.targetText} numberOfLines={1}>
                {target.label}
              </NativeText>
            </Pressable>
          ))}
        </View>
        <NativeText style={styles.note}>{t('share.note')}</NativeText>
      </View>
    </BottomSheet>
  );
}

// As in the screen, on the shared sheet (scrim, corners and grabber): below the grabber, padded 18 20 34
// with 18 between rows; "Share" 20/700 and a 40 close; the piece in a 1dp box of 16 corners padded 10,
// its photo 64 by 80 with 10 corners; tiles 56 square, 16 corners, 62 apart.
// Dark: the sheet #1A1512 (BottomSheet), icons paper, the tiles #241D19 and % off amber.
const useStyles = makeStyles((c) => ({
  content: { paddingTop: 18, paddingHorizontal: 20, paddingBottom: 34, gap: 18 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: c.textPrimary, fontFamily: fontFamily.bold, fontSize: 20, letterSpacing: -0.3 },
  close: { width: 40, height: 40, marginRight: -8, alignItems: 'center', justifyContent: 'center' },
  piece: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: c.border,
  },
  photo: { width: 64, height: 80, borderRadius: 10, backgroundColor: c.cardPlaceholder },
  pieceText: { flex: 1, minWidth: 0, gap: 4 },
  pieceTitle: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  prices: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  price: { color: c.textBrand, fontFamily: fontFamily.bold, fontSize: 15 },
  mrp: { color: c.placeholder, fontFamily: fontFamily.regular, fontSize: 12, textDecorationLine: 'line-through' },
  off: { color: c.discountText, fontFamily: fontFamily.bold, fontSize: 12 },
  link: { color: c.textTertiary, fontFamily: fontFamily.regular, fontSize: 12.5 },
  targets: { flexDirection: 'row', justifyContent: 'space-between' },
  target: { width: 62, alignItems: 'center', gap: 7 },
  tile: {
    width: 56,
    height: 56,
    borderRadius: 16,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  targetText: { color: c.textSecondary, fontFamily: fontFamily.regular, fontSize: 11.5 },
  note: {
    color: c.textTertiary,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
}));
