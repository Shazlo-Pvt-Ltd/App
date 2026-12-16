import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { formatPaise } from '../../lib/money';
import { Gradient } from '../primitives/Gradient';
import { colors, fontFamily } from '../tokens';
import { brandLine, photoUrls, priceLine, sizeOptions, type CardProduct } from './productDisplay';
import { ShareSheet } from './ShareSheet';

export interface ProductCardFrontProps {
  product: CardProduct;
  /** The size picked on this card, so an up-swipe knows what to add. */
  pickedVariantId: string | null;
  onPickSize: (variantId: string | null) => void;
  onDetails: () => void;
  /** Only the top card takes taps; the ones behind it are scenery. */
  interactive: boolean;
  /** "Size M picked · swipe up to add to bag" over the photo. Off where swiping adds nothing. */
  sizeHint?: boolean;
}

const INFO_ICON_DP = 28;
const SHARE_ICON_DP = 26;
const HINT_ICON_DP = 14;

/**
 * The front of a product card (design screens "Discover", "LikedCard" and "CardView"): the photo
 * with its progress segments and tap zones, the Share and details buttons, and over a dark fade the
 * size chips, brand, title and price. Share (design "ShareProduct") shows on a card that takes taps
 * and has Core's link.
 *
 * Left out on purpose: the design's Size guide link (its screen comes later), and its rating line.
 */
export function ProductCardFront({
  product,
  pickedVariantId,
  onPickSize,
  onDetails,
  interactive,
  sizeHint = true,
}: ProductCardFrontProps) {
  const { t } = useTranslation();
  const photos = photoUrls(product);
  const [photo, setPhoto] = useState(0);
  const sizes = sizeOptions(product);
  const price = priceLine(product, pickedVariantId);
  const picked = sizes.find((size) => size.variantId === pickedVariantId);
  const [sharing, setSharing] = useState(false);
  const shareUrl = interactive ? product.shareUrl : null;

  return (
    <View style={styles.card} pointerEvents={interactive ? 'auto' : 'none'}>
      {photos[photo] ? (
        <Image
          source={{ uri: photos[photo] }}
          recyclingKey={`${product.id}-${photo}`}
          contentFit="cover"
          cachePolicy="memory-disk"
          accessibilityLabel={product.title}
          style={StyleSheet.absoluteFill}
        />
      ) : null}

      {photos.length > 1 ? (
        <View style={styles.segments} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {photos.map((url, index) => (
            <View key={url + index} style={[styles.segment, index === photo ? styles.segmentOn : null]} />
          ))}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('card.previousPhoto')}
        onPress={() => setPhoto((index) => Math.max(0, index - 1))}
        style={[styles.zone, styles.zonePrevious]}
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('card.nextPhoto')}
        onPress={() => setPhoto((index) => Math.min(photos.length - 1, index + 1))}
        style={[styles.zone, styles.zoneNext]}
      />
      {shareUrl ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('card.share')}
          onPress={() => setSharing(true)}
          style={styles.share}
        >
          <Ionicons name="arrow-redo" size={SHARE_ICON_DP} color={colors.textPrimary} />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('card.details')}
        onPress={onDetails}
        style={styles.info}
      >
        <Ionicons name="information-circle-outline" size={INFO_ICON_DP} color={colors.textPrimary} />
      </Pressable>

      <Gradient
        colors={['rgba(0, 0, 0, 0)', 'rgba(0, 0, 0, 0.5)', 'rgba(0, 0, 0, 0.84)']}
        locations={[0, 0.45, 1]}
        style={styles.fade}
        pointerEvents="box-none"
      >
        {picked && sizeHint ? (
          <View style={styles.hint}>
            <Ionicons name="arrow-up" size={HINT_ICON_DP} color={colors.textOnBrand} />
            <NativeText style={styles.hintText}>{t('card.sizePicked', { size: picked.label })}</NativeText>
          </View>
        ) : null}
        {sizes.length > 0 ? (
          <View style={styles.sizes}>
            {sizes.map((size) => {
              const on = size.variantId === pickedVariantId;
              return (
                <Pressable
                  key={size.variantId}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on, disabled: size.soldOut }}
                  accessibilityLabel={
                    size.soldOut
                      ? t('card.sizeSoldOut', { size: size.label })
                      : on
                        ? t('card.sizeSelected', { size: size.label })
                        : t('card.selectSize', { size: size.label })
                  }
                  disabled={size.soldOut}
                  onPress={() => onPickSize(on ? null : size.variantId)}
                  style={[styles.chip, on ? styles.chipOn : null, size.soldOut ? styles.chipSoldOut : null]}
                >
                  <NativeText
                    style={[
                      styles.chipText,
                      on ? styles.chipTextOn : null,
                      size.soldOut ? styles.chipTextSoldOut : null,
                    ]}
                  >
                    {size.label}
                  </NativeText>
                </Pressable>
              );
            })}
          </View>
        ) : null}
        <View style={styles.bottom}>
          <View style={styles.names}>
            <NativeText style={styles.brand} numberOfLines={1}>
              {brandLine(product)}
            </NativeText>
            <NativeText style={styles.title} numberOfLines={2}>
              {product.title}
            </NativeText>
          </View>
          <View style={styles.prices}>
            {price.mrpPaise ? (
              <View style={styles.mrpRow}>
                <NativeText
                  style={styles.mrp}
                  accessibilityLabel={t('card.mrp', { price: formatPaise(price.mrpPaise) })}
                >
                  {formatPaise(price.mrpPaise)}
                </NativeText>
                <NativeText style={styles.off}>{t('card.percentOff', { percent: price.discountPercent })}</NativeText>
              </View>
            ) : null}
            <NativeText style={styles.price}>{formatPaise(price.pricePaise)}</NativeText>
          </View>
        </View>
      </Gradient>
      {shareUrl ? (
        <ShareSheet
          product={product}
          url={shareUrl}
          pickedVariantId={pickedVariantId}
          visible={sharing}
          onClose={() => setSharing(false)}
        />
      ) : null}
    </View>
  );
}

const WHITE = colors.textOnBrand;

// Exactly as in the screen: 22 corners; segments 10 from the top, 14 from the sides; the fade padded
// 90 18 18 with 12 between rows; chips 30 high; brand 12/700, title 17/500, price 30/600.
const styles = StyleSheet.create({
  card: {
    flex: 1,
    borderRadius: 22,
    overflow: 'hidden',
    backgroundColor: colors.cardPlaceholder,
    shadowColor: '#111111',
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  segments: { position: 'absolute', top: 10, left: 14, right: 14, flexDirection: 'row', gap: 4 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(17, 17, 17, 0.16)' },
  segmentOn: { backgroundColor: 'rgba(17, 17, 17, 0.75)' },
  zone: { position: 'absolute', top: 70, bottom: 140 },
  zonePrevious: { left: 0, width: '40%' },
  zoneNext: { right: 0, width: '60%' },
  share: {
    position: 'absolute',
    top: 20,
    left: 10,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  info: {
    position: 'absolute',
    top: 20,
    right: 10,
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingTop: 90,
    paddingHorizontal: 18,
    paddingBottom: 18,
    gap: 12,
  },
  hint: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  hintText: { color: WHITE, fontFamily: fontFamily.medium, fontSize: 12 },
  sizes: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minWidth: 34,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.75)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { borderWidth: 1.5, borderColor: WHITE, backgroundColor: WHITE },
  chipSoldOut: { opacity: 0.45 },
  chipText: { color: WHITE, fontFamily: fontFamily.medium, fontSize: 12 },
  chipTextOn: { color: colors.textPrimary, fontFamily: fontFamily.extrabold },
  chipTextSoldOut: { fontFamily: fontFamily.semibold, textDecorationLine: 'line-through' },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  names: { maxWidth: '56%', gap: 3 },
  brand: {
    color: WHITE,
    opacity: 0.85,
    fontFamily: fontFamily.bold,
    fontSize: 12,
    letterSpacing: 1.2,
    textTransform: 'uppercase',
  },
  title: { color: WHITE, fontFamily: fontFamily.medium, fontSize: 17, lineHeight: 21 },
  prices: { alignItems: 'flex-end', gap: 6, flexShrink: 0 },
  mrpRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  mrp: { color: WHITE, opacity: 0.7, fontFamily: fontFamily.regular, fontSize: 13, textDecorationLine: 'line-through' },
  off: { color: colors.accent, fontFamily: fontFamily.bold, fontSize: 13 },
  price: { color: WHITE, fontFamily: fontFamily.semibold, fontSize: 30, lineHeight: 30, letterSpacing: -0.8 },
});
