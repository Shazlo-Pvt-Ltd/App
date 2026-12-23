import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';

import { useTranslation } from '../../lib/i18n';
import { formatPaise } from '../../lib/money';
import { Gradient } from '../primitives/Gradient';
import { Icon } from '../primitives/Icon';
import { makeStyles, useWashes } from '../theme';
import { fontFamily, radii } from '../tokens';
import { captionOpacityAt, PHOTO_REST_SCALE } from './photoZoom';
import { photoUrls, priceLine, ratingLine, sizeOptions, type CardProduct } from './productDisplay';
import { ShareSheet } from './ShareSheet';

/**
 * How the photo sits on the card. `full`: the photo covers the whole card (Discover, Liked).
 * `short`: the photo covers the top of a dark base and fades into it (a piece in a closet, S-25, and
 * in the bag, S-30).
 */
export type CardPhotoLayout = 'full' | 'short';

export interface ProductCardFrontProps {
  product: CardProduct;
  /** The size picked on this card, so an up-swipe knows what to add. */
  pickedVariantId: string | null;
  onPickSize: (variantId: string | null) => void;
  onDetails: () => void;
  /** Opens the size guide (S-13). The link shows only with this and Core's size chart. */
  onSizeGuide?: () => void;
  /** Only the top card takes taps; the ones behind it are scenery. */
  interactive: boolean;
  /** "Size M picked · swipe up to add to bag" over the photo. Off where swiping adds nothing. */
  sizeHint?: boolean;
  /** Defaults to `full`. Only the closet piece and the bag piece use `short`. */
  photoLayout?: CardPhotoLayout;
  /**
   * The photo's scale while a pinch zooms it (book A-SW-05 · 1): the photo grows inside the card and
   * the caption (sizes, title, price, Size guide) fades out while it is zoomed. The caller owns the
   * pinch; without this the photo never zooms.
   */
  photoZoom?: SharedValue<number>;
}

const INFO_ICON_DP = 28;
const SHARE_ICON_DP = 26;
const HINT_ICON_DP = 13;
const STAR_ICON_DP = 14;
/** The full card's shade runs this far up from the bottom, however tall the card (S-10, S-19). */
const FULL_SHADE_DP = 227;
/** The short layout is measured on a 624-high card (S-25, S-30) and scales with the card. */
const SHORT_CARD_DP = 624;
/** The title box is 167 wide on a 358 card, so 167 of the 322 between the side paddings. */
const TITLE_SHARE = `${(167 / 322) * 100}%` as const;

function shortShare(dp: number): `${number}%` {
  return `${(dp / SHORT_CARD_DP) * 100}%`;
}

/**
 * The front of a product card (S-10, S-11, S-14, S-19, S-25, S-30): the photo with its progress
 * segments and tap zones, the Share and details buttons, and over a dark shade the size chips with
 * the Size guide link, the title, and the rating, MRP and price (change 3). There is no brand line.
 * Share shows on a card that takes taps and has Core's link.
 */
export function ProductCardFront({
  product,
  pickedVariantId,
  onPickSize,
  onDetails,
  onSizeGuide,
  interactive,
  sizeHint = true,
  photoLayout = 'full',
  photoZoom,
}: ProductCardFrontProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const w = useWashes();
  const photos = photoUrls(product);
  const [photo, setPhoto] = useState(0);
  const sizes = sizeOptions(product);
  const price = priceLine(product, pickedVariantId);
  const rating = ratingLine(product);
  const picked = sizes.find((size) => size.variantId === pickedVariantId);
  const [sharing, setSharing] = useState(false);
  const shareUrl = interactive ? product.shareUrl : null;
  const sizeGuide = product.sizeChart && onSizeGuide ? onSizeGuide : null;
  const short = photoLayout === 'short';
  // Hooks run on every card; only a card given photoZoom draws its photo and caption through them.
  const still = useSharedValue(PHOTO_REST_SCALE);
  const scale = photoZoom ?? still;
  const photoStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }), [scale]);
  const captionStyle = useAnimatedStyle(() => ({ opacity: captionOpacityAt(scale.value) }), [scale]);
  const zoomable = photoZoom !== undefined;

  const photoImage = photos[photo] ? (
    <Image
      source={{ uri: photos[photo] }}
      recyclingKey={`${product.id}-${photo}`}
      contentFit="cover"
      cachePolicy="memory-disk"
      accessibilityLabel={product.title}
      style={StyleSheet.absoluteFill}
    />
  ) : null;
  // A zoomed photo grows inside the card, which clips it.
  const image =
    zoomable && photoImage ? (
      <Animated.View style={[StyleSheet.absoluteFill, photoStyle]} pointerEvents="none" testID="card-photo-zoom">
        {photoImage}
      </Animated.View>
    ) : (
      photoImage
    );

  return (
    <View style={[styles.card, short ? styles.cardShort : null]} pointerEvents={interactive ? 'auto' : 'none'}>
      {short ? (
        <>
          <View style={styles.shortPhoto}>{image}</View>
          <Gradient
            colors={w.photoFade.colors}
            locations={w.photoFade.locations}
            style={styles.shortFade}
            pointerEvents="none"
          />
        </>
      ) : (
        image
      )}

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
          <Icon name="share" filled size={SHARE_ICON_DP} color="inkFixed" />
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('card.details')}
        onPress={onDetails}
        style={styles.info}
      >
        <Icon name="info" size={INFO_ICON_DP} color="inkFixed" />
      </Pressable>

      {zoomable ? (
        <Animated.View
          style={[short ? styles.shortShade : styles.fullShade, captionStyle]}
          pointerEvents="none"
          testID="card-shade"
        >
          <Gradient colors={w.photoShade.colors} locations={w.photoShade.locations} style={StyleSheet.absoluteFill} />
        </Animated.View>
      ) : (
        <Gradient
          colors={w.photoShade.colors}
          locations={w.photoShade.locations}
          style={short ? styles.shortShade : styles.fullShade}
          pointerEvents="none"
        />
      )}
      <Animated.View
        style={[styles.content, zoomable ? captionStyle : null]}
        pointerEvents="box-none"
        testID="card-caption"
      >
        {picked && sizeHint ? (
          <View style={styles.hint}>
            <Icon name="arrowU" size={HINT_ICON_DP} color="textOnPhoto" />
            <NativeText style={styles.hintText} numberOfLines={1}>
              {t('card.sizePicked', { size: picked.label })}
            </NativeText>
          </View>
        ) : null}
        {sizes.length > 0 || sizeGuide ? (
          <View style={styles.sizesRow} pointerEvents="box-none">
            <View style={styles.sizes} pointerEvents="box-none">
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
            {sizeGuide ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('card.sizeGuide')}
                accessibilityHint={t('card.openSizeGuide')}
                onPress={sizeGuide}
                hitSlop={SIZE_GUIDE_HIT_SLOP}
                style={styles.sizeGuide}
              >
                <NativeText style={styles.sizeGuideText}>{t('card.sizeGuide')}</NativeText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
        <View style={[styles.bottom, sizes.length > 0 || sizeGuide ? styles.bottomUnderSizes : null]}>
          <NativeText style={styles.title} numberOfLines={2}>
            {product.title}
          </NativeText>
          <View style={styles.prices}>
            {rating ? (
              <View
                style={styles.ratingRow}
                accessible
                accessibilityLabel={t('card.rating', { average: rating.average, count: rating.count })}
              >
                <NativeText style={styles.ratingAverage}>{rating.average}</NativeText>
                <Icon name="star" filled size={STAR_ICON_DP} color="accent" />
                <NativeText style={styles.ratingBar}>|</NativeText>
                <NativeText style={styles.ratingCount}>
                  {t('card.reviews', { count: rating.count, formatted: rating.compactCount })}
                </NativeText>
              </View>
            ) : null}
            {price.mrpPaise ? (
              <View style={[styles.mrpRow, rating ? styles.mrpRowUnderRating : null]}>
                <NativeText
                  style={styles.mrp}
                  accessibilityLabel={t('card.mrp', { price: formatPaise(price.mrpPaise) })}
                >
                  {formatPaise(price.mrpPaise)}
                </NativeText>
                {price.discountPercent != null ? (
                  <NativeText style={styles.off}>{t('card.percentOff', { percent: price.discountPercent })}</NativeText>
                ) : null}
              </View>
            ) : null}
            <NativeText style={[styles.price, rating || price.mrpPaise ? styles.priceUnderRows : null]}>
              {formatPaise(price.pricePaise)}
            </NativeText>
          </View>
        </View>
      </Animated.View>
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

/** The link's label is 16 high on a 30-high row; this makes its target 44 high. */
const SIZE_GUIDE_HIT_SLOP = { top: 7, bottom: 7, left: 4, right: 8 } as const;

// Exactly as in the screens: 22 corners; segments 10 from the top, 14 from the sides; the content 18
// from the sides and the bottom; the hint 12 above the chips, the chips 15 above the bottom row; in
// the price column the rating row, 5 below it the MRP row, 4 below that the price.
// Dark keeps the card front as it is (deck.md S-10): every colour here is fixed but the placeholder
// behind a photo that has not loaded.
const useStyles = makeStyles((c) => ({
  card: {
    flex: 1,
    borderRadius: radii.xl,
    overflow: 'hidden',
    backgroundColor: c.cardPlaceholder,
    shadowColor: c.shadowInk,
    shadowOpacity: 0.12,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 10 },
    elevation: 6,
  },
  cardShort: { backgroundColor: c.cardBase },
  // S-25 and S-30: the photo 0 to 475, the fade 375 to 476, the shade 397 to the bottom, of 624.
  shortPhoto: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: shortShare(475),
    overflow: 'hidden',
    backgroundColor: c.cardPlaceholder,
  },
  shortFade: { position: 'absolute', left: 0, right: 0, top: shortShare(375), height: shortShare(101) },
  shortShade: { position: 'absolute', left: 0, right: 0, top: shortShare(397), bottom: 0 },
  fullShade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: FULL_SHADE_DP },
  segments: { position: 'absolute', top: 10, left: 14, right: 14, flexDirection: 'row', gap: 4 },
  segment: { flex: 1, height: 3, borderRadius: 2, backgroundColor: c.segmentOff },
  segmentOn: { backgroundColor: c.segmentOn },
  zone: { position: 'absolute', top: 70, bottom: 140 },
  zonePrevious: { left: 0, width: '40%' },
  zoneNext: { right: 0, width: '60%' },
  share: {
    position: 'absolute',
    top: 22,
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
  content: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 18, paddingBottom: 18 },
  hint: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 26,
    paddingLeft: 9,
    paddingRight: 10,
    marginBottom: 12,
    borderRadius: 13,
    backgroundColor: c.hintPill,
  },
  hintText: { flexShrink: 1, color: c.textOnPhoto, fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 16 },
  sizesRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  sizes: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minWidth: 34,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: c.onPhotoChipBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { borderWidth: 1.5, borderColor: c.textOnPhoto, backgroundColor: c.textOnPhoto },
  chipSoldOut: { opacity: 0.45 },
  chipText: { color: c.textOnPhoto, fontFamily: fontFamily.medium, fontSize: 12 },
  chipTextOn: { color: c.inkFixed, fontFamily: fontFamily.extrabold },
  chipTextSoldOut: { fontFamily: fontFamily.semibold, textDecorationLine: 'line-through' },
  sizeGuide: { height: 30, justifyContent: 'center' },
  sizeGuideText: {
    color: c.textOnPhoto,
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    lineHeight: 16,
    textDecorationLine: 'underline',
  },
  bottom: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12 },
  bottomUnderSizes: { marginTop: 15 },
  title: {
    maxWidth: TITLE_SHARE,
    flexShrink: 1,
    color: c.textOnPhoto,
    fontFamily: fontFamily.medium,
    fontSize: 17,
    lineHeight: 21.25,
  },
  prices: { alignItems: 'flex-end', flexShrink: 0 },
  ratingRow: { flexDirection: 'row', alignItems: 'center', height: 16, gap: 5 },
  ratingAverage: { color: c.textOnPhoto, fontFamily: fontFamily.semibold, fontSize: 13, lineHeight: 16 },
  ratingBar: { color: c.onPhotoFaint, fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 16 },
  ratingCount: { color: c.textOnPhoto, fontFamily: fontFamily.medium, fontSize: 13, lineHeight: 16 },
  mrpRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  mrpRowUnderRating: { marginTop: 5 },
  mrp: {
    color: c.onPhotoMuted,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 16,
    textDecorationLine: 'line-through',
  },
  off: { color: c.accent, fontFamily: fontFamily.bold, fontSize: 13, lineHeight: 16 },
  price: {
    color: c.textOnPhoto,
    fontFamily: fontFamily.semibold,
    fontSize: 30,
    lineHeight: 30,
    letterSpacing: -0.8,
  },
  priceUnderRows: { marginTop: 4 },
}));
