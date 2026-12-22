import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, StyleSheet, Text as NativeText, View, type LayoutChangeEvent } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { brandLine, fontFamily, Icon, makeStyles, photoUrls, radii } from '../../../ui';
import type { BagLine } from '../api/bag';
import type { BagSizeVariant } from '../api/bagSizes';
import { isSoldOut } from '../domain/bagLines';
import { BagSizeChip, type BagSizeChipState } from './BagSizeChip';

export interface BagItemProps {
  line: BagLine;
  /** Every size of the piece, once Core has said; null until then, and the line shows no chips. */
  sizes: readonly BagSizeVariant[] | null;
  /** The sizes of this piece that other lines hold (variant ids). */
  heldElsewhere: ReadonlySet<string>;
  /** A change to this line is on its way: its chips, Size guide, Move and remove wait. */
  busy: boolean;
  /**
   * A size change to any line of the bag is on its way: the chips are disabled, and read as such,
   * until it is over (one size change at a time).
   */
  sizesLocked?: boolean;
  /** Another size that can be bought was tapped. */
  onChangeSize: (variant: BagSizeVariant) => void;
  /** A size another line holds was tapped. */
  onSizeHeld: (size: string) => void;
  onRemove: () => void;
  /** Takes one piece off a line of more than one; the line offers it only then. */
  onReduce?: () => void;
  /** Opens the piece's own card. */
  onOpen: () => void;
  /** Opens the card on its size guide; only for a piece with a size chart. */
  onSizeGuide?: () => void;
  /** Move to closet (P4b): saves the piece to a closet, then takes it out of the bag. */
  onMove?: () => void;
}

/** Where the line's size sits in the design, before the card has been laid out: 80 from the top. */
const SIZE_ROW_TOP_DP = 80;
const CARD_PADDING_DP = 10;
const REMOVE_ICON_DP = 20;
const MOVE_ICON_DP = 15;
/** The remove box is 36: 4 more each side gives 44. */
const REMOVE_HIT_SLOP = 4;
/** Size guide and Move to closet are 32 high: 8 more above and below keeps a 48 touch target. */
const ROW_HEIGHT_DP = 32;
const ROW_HIT_SLOP = { top: 8, bottom: 8, left: 4, right: 4 };

/**
 * One line of My Bag (S-28, S-29): photo, brand, name and the unit price, the line's size with a
 * chip for every size of the piece, Size guide and Move to closet, and the cross that removes it.
 * Tapping another size changes the line to it. There is no quantity stepper: the bag holds one
 * piece of each size (decided 2026-12-21). A line Core still holds more of says how many, with
 * Remove one beside it, so it can come down to one without leaving the bag.
 *
 * A size sold out since it went into the bag (change 8): the whole card sits under a grey cover in
 * a red ring, with SOLD OUT on the photo and the size line in red above the cover. The chips, Size
 * guide and Move to closet are greyed under it but still work, so another size fixes the line.
 */
export function BagItem({
  line,
  sizes,
  heldElsewhere,
  busy,
  sizesLocked = false,
  onChangeSize,
  onSizeHeld,
  onRemove,
  onReduce,
  onOpen,
  onSizeGuide,
  onMove,
}: BagItemProps) {
  const styles = useStyles();
  const { t } = useTranslation();
  const { product, variant } = line;
  const photo = photoUrls(product)[0];
  const soldOut = isSoldOut(line);
  const [sizeTop, setSizeTop] = useState(SIZE_ROW_TOP_DP);
  const sized = (sizes ?? []).filter((option) => option.size);
  // No size of the piece left to change to (or a piece without sizes): the line cannot be fixed.
  const noSizeLeft = !variant.size || (sizes !== null && !sized.some((option) => option.inStock !== false));
  const sizeLine = soldOut
    ? noSizeLeft
      ? t('bag.pieceSoldOut')
      : t('bag.sizeNotAvailable', { size: variant.size })
    : variant.size
      ? t('bag.size', { size: variant.size })
      : null;

  function chipState(option: BagSizeVariant): BagSizeChipState {
    if (option.inStock === false) return 'soldOut';
    if (option.id === variant.id) return 'chosen';
    return heldElsewhere.has(option.id) ? 'held' : 'normal';
  }

  function chipLabel(state: BagSizeChipState, size: string): string {
    switch (state) {
      case 'soldOut':
        return t('card.sizeSoldOut', { size });
      case 'chosen':
        return t('card.sizeSelected', { size });
      case 'held':
        return t('bag.sizeInBag', { size });
      case 'normal':
        return t('bag.changeSize', { size });
    }
  }

  function onSizeRowLayout(event: LayoutChangeEvent): void {
    setSizeTop(CARD_PADDING_DP + event.nativeEvent.layout.y);
  }

  return (
    <View
      style={styles.card}
      testID="bag-line"
      accessibilityLabel={
        soldOut ? t('bag.soldOutLine', { title: product.title, size: variant.size ?? '' }) : undefined
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('bag.open', { title: product.title })}
        onPress={onOpen}
        style={styles.photo}
      >
        {photo ? (
          <Image
            source={{ uri: photo }}
            recyclingKey={line.id}
            contentFit="cover"
            cachePolicy="memory-disk"
            style={StyleSheet.absoluteFill}
          />
        ) : null}
      </Pressable>

      <View style={styles.info}>
        <NativeText style={styles.brand} numberOfLines={1}>
          {brandLine(product)}
        </NativeText>
        <NativeText style={styles.name} numberOfLines={1}>
          {product.title}
        </NativeText>
        <NativeText style={styles.price}>{formatPaise(variant.pricePaise)}</NativeText>

        {sizeLine ? (
          <View style={styles.sizeRow} onLayout={onSizeRowLayout}>
            {/* On a sold-out line the red copy above the cover is the one seen and read. */}
            <NativeText
              style={[styles.size, soldOut ? [styles.soldOutSize, styles.underCover] : null]}
              numberOfLines={1}
              accessibilityElementsHidden={soldOut}
              importantForAccessibility={soldOut ? 'no-hide-descendants' : 'auto'}
            >
              {sizeLine}
            </NativeText>
          </View>
        ) : null}

        {line.quantity > 1 ? (
          <View style={styles.actions} testID="bag-quantity">
            <NativeText style={styles.size} numberOfLines={1}>
              {t('bag.qty', { count: line.quantity })}
            </NativeText>
            {onReduce ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('bag.removeOneLabel', { title: product.title, count: line.quantity })}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onReduce}
                hitSlop={ROW_HIT_SLOP}
                style={({ pressed }) => [styles.move, pressed ? styles.pressed : null]}
              >
                <NativeText style={styles.moveText}>{t('bag.removeOne')}</NativeText>
              </Pressable>
            ) : null}
          </View>
        ) : null}

        {sized.length > 0 ? (
          <View style={styles.chips}>
            {sized.map((option) => {
              const state = chipState(option);
              const size = option.size ?? '';
              return (
                <BagSizeChip
                  key={option.id}
                  label={size}
                  state={state}
                  accessibilityLabel={chipLabel(state, size)}
                  disabled={busy || sizesLocked || state === 'soldOut'}
                  onPress={() => {
                    if (state === 'held') onSizeHeld(size);
                    else if (state === 'normal') onChangeSize(option);
                  }}
                />
              );
            })}
          </View>
        ) : sizes === null && variant.size ? (
          // Room for the chips while Core says which sizes the piece has.
          <View style={styles.chipsPending} />
        ) : null}

        {onSizeGuide || onMove ? (
          <View style={styles.actions}>
            {onSizeGuide ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('bag.sizeGuide')}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onSizeGuide}
                hitSlop={ROW_HIT_SLOP}
                style={styles.sizeGuideHit}
              >
                <NativeText style={styles.sizeGuide}>{t('bag.sizeGuide')}</NativeText>
              </Pressable>
            ) : null}
            {onMove ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('bag.moveLabel', { title: product.title })}
                accessibilityState={{ disabled: busy }}
                disabled={busy}
                onPress={onMove}
                hitSlop={ROW_HIT_SLOP}
                style={({ pressed }) => [styles.move, pressed ? styles.pressed : null]}
              >
                <Icon name="bookmark" size={MOVE_ICON_DP} color="textBrand" />
                <NativeText style={styles.moveText}>{t('bag.move')}</NativeText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>

      {soldOut ? (
        <>
          <View style={styles.cover} pointerEvents="none" testID="bag-sold-out-cover" />
          <View style={styles.ring} pointerEvents="none" testID="bag-sold-out-ring" />
          <View style={styles.badge} pointerEvents="none" testID="bag-sold-out-badge">
            <NativeText style={styles.badgeText}>{t('bag.soldOutBadge')}</NativeText>
          </View>
          {sizeLine ? (
            <NativeText
              style={[styles.size, styles.soldOutSize, styles.aboveCover, { top: sizeTop }]}
              numberOfLines={1}
              pointerEvents="none"
            >
              {sizeLine}
            </NativeText>
          ) : null}
        </>
      ) : null}

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('bag.remove', { title: product.title })}
        accessibilityState={{ disabled: busy }}
        disabled={busy}
        onPress={onRemove}
        hitSlop={REMOVE_HIT_SLOP}
        style={styles.remove}
      >
        <Icon name="x" size={REMOVE_ICON_DP} />
      </Pressable>
    </View>
  );
}

/** Over the whole card. */
const FILL = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 } as const;

// As in the screens: a 366-wide white card with 16 corners, padded 10 (8 below), at least 178 high;
// the photo 96 x 143 with 12 corners; the text 14 after it: brand 16/600 at 14, name 15/400 #6B6B72,
// price 17/600, the size 14/400 #4A4A50 at 80, chips at 98, Size guide and Move to closet at 138;
// the cross 20 in a 36 box at 326, 8. Dark (dark.md S-28): the card #1A1512; a sold-out line a
// #E8605A ring and SOLD OUT pill with a #17120E label over a #0E0B09 cover at 62%; Move to closet
// #241D19 with #FFFCE3 text and icon (conflicts 5, 6 and 11).
const useStyles = makeStyles((c) => ({
  card: {
    flexDirection: 'row',
    gap: 14,
    minHeight: 178,
    paddingTop: CARD_PADDING_DP,
    paddingHorizontal: CARD_PADDING_DP,
    paddingBottom: 8,
    borderRadius: radii.card,
    backgroundColor: c.card,
  },
  photo: {
    width: 96,
    height: 143,
    borderRadius: radii.md,
    overflow: 'hidden',
    backgroundColor: c.cardPlaceholder,
  },
  info: { flex: 1, minWidth: 0, paddingTop: 4 },
  brand: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 20, paddingRight: 34 },
  name: { color: c.textTertiary, fontFamily: fontFamily.regular, fontSize: 15, lineHeight: 20, paddingRight: 34 },
  price: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 17, lineHeight: 21 },
  sizeRow: { flexDirection: 'row', gap: 10, marginTop: 5 },
  size: {
    flexShrink: 1,
    color: c.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 17,
  },
  soldOutSize: { color: c.soldOutText, fontFamily: fontFamily.semibold },
  // Keeps the size line's room in the card; the copy above the cover is drawn in its place.
  underCover: { opacity: 0 },
  aboveCover: { position: 'absolute', left: CARD_PADDING_DP + 96 + 14, right: CARD_PADDING_DP },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 1 },
  chipsPending: { height: 32, marginTop: 1 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 8, height: ROW_HEIGHT_DP, marginTop: 8 },
  // The link's text is 17 high: the press area takes the row's 32.
  sizeGuideHit: { height: ROW_HEIGHT_DP, justifyContent: 'center' },
  sizeGuide: {
    color: c.textBrand,
    fontFamily: fontFamily.medium,
    fontSize: 14,
    lineHeight: 17,
    textDecorationLine: 'underline',
  },
  // Move to closet: a pale navy pill 32 high with 16 corners, bookmark 15, 6 gap, 14/500 navy.
  move: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: ROW_HEIGHT_DP,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: c.brandSoft,
  },
  pressed: { opacity: 0.85 },
  moveText: { color: c.textBrand, fontFamily: fontFamily.medium, fontSize: 14, lineHeight: 17 },
  // Change 8: #F5F5F7 at 70% over the whole card, then a 2dp red ring.
  cover: { ...FILL, borderRadius: radii.card, backgroundColor: c.soldOutCover },
  ring: {
    ...FILL,
    borderRadius: radii.card,
    borderWidth: 2,
    borderColor: c.soldOut,
  },
  // SOLD OUT, 72 x 20 with 10 corners, centred on the photo.
  badge: {
    position: 'absolute',
    left: CARD_PADDING_DP + (96 - 72) / 2,
    top: CARD_PADDING_DP + (143 - 20) / 2,
    width: 72,
    height: 20,
    borderRadius: 10,
    backgroundColor: c.soldOut,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: {
    color: c.textOnBrand,
    fontFamily: fontFamily.bold,
    fontSize: 10,
    lineHeight: 12,
    letterSpacing: 0.8,
  },
  remove: {
    position: 'absolute',
    top: 8,
    right: 4,
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
