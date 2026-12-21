import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, ScrollView, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../lib/i18n';
import { formatPaise } from '../../lib/money';
import { Button } from '../primitives/Button';
import { Text } from '../primitives/Text';
import { makeStyles } from '../theme';
import { fontFamily, MIN_TOUCH_TARGET_DP, radii, typography } from '../tokens';
import { BottomSheet } from './BottomSheet';
import { photoUrls, sizeOptions, type CardProduct, type SizeOption } from './productDisplay';

export interface SizesSheetProps {
  /** The chosen pieces that come in more than one size; null hides the sheet. */
  pieces: readonly CardProduct[] | null;
  /** How many pieces go in the bag in all, these and the one-size ones. */
  total: number;
  onCancel: () => void;
  /** Every piece here has a size: variant ids, one per piece, in the order of `pieces`. */
  onAdd: (variantIds: string[]) => void;
  /**
   * The money total once every piece has a size, given the variant ids picked (one per piece, in
   * order). The button then reads "Add 2 to bag · ₹3,549"; null, or no function, shows the count alone.
   */
  totalPaise?: (variantIds: string[]) => number | null;
  /**
   * Sizes already in the bag. The bag holds one piece per size, so these say "In your bag" and
   * cannot be picked.
   */
  disabledVariantIds?: ReadonlySet<string>;
}

/**
 * Pick sizes (decided 2026-12-17; there is no design screen): before chosen pieces go in the bag,
 * each that comes in more than one size gets one picked, with size chips like the bag's. Closets
 * use it for a closet's chosen pieces, and Liked for one piece.
 */
export function SizesSheet({ pieces, total, onCancel, onAdd, totalPaise, disabledVariantIds }: SizesSheetProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const [picked, setPicked] = useState<Record<string, string>>({});
  const shown = pieces ?? [];

  const inBag = (size: SizeOption): boolean => disabledVariantIds?.has(size.variantId) ?? false;
  // A pick counts only while its size can still be had: the pieces or the bag may change under it.
  const choice = (piece: CardProduct): string | null => {
    const size = sizeOptions(piece).find((option) => option.variantId === picked[piece.id]);
    return size && !size.soldOut && !inBag(size) ? size.variantId : null;
  };
  const choices = shown.map(choice);
  const variantIds = shown.length > 0 && choices.every((id): id is string => id !== null) ? choices : null;
  const money = variantIds && totalPaise ? totalPaise(variantIds) : null;
  const label =
    money === null
      ? t('sizesSheet.add', { count: total })
      : t('sizesSheet.addWithTotal', { count: total, total: formatPaise(money) });

  function close(): void {
    setPicked({});
    onCancel();
  }

  function add(): void {
    if (!variantIds) return;
    setPicked({});
    onAdd(variantIds);
  }

  return (
    <BottomSheet
      visible={pieces !== null}
      onClose={close}
      accessibilityLabel={t('sizesSheet.title')}
      testID="sizes-sheet"
    >
      <View style={styles.content}>
        <Text variant="heading" accessibilityRole="header">
          {t('sizesSheet.title')}
        </Text>
        <Text variant="bodySmall" color="textSecondary">
          {t('sizesSheet.body')}
        </Text>
        <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
          {shown.map((piece) => {
            const photo = photoUrls(piece)[0];
            return (
              <View key={piece.id} style={styles.row}>
                {photo ? (
                  <Image
                    source={{ uri: photo }}
                    contentFit="cover"
                    style={styles.photo}
                    accessibilityIgnoresInvertColors
                  />
                ) : (
                  <View style={styles.photo} />
                )}
                <View style={styles.rowText}>
                  <NativeText style={styles.pieceTitle} numberOfLines={1}>
                    {piece.title}
                  </NativeText>
                  <View
                    style={styles.chips}
                    accessibilityRole="radiogroup"
                    accessibilityLabel={t('sizesSheet.for', { title: piece.title })}
                  >
                    {sizeOptions(piece).map((size) => {
                      const on = picked[piece.id] === size.variantId;
                      // Sold out comes first: a size that sold out while in the bag cannot be had again either.
                      const held = !size.soldOut && inBag(size);
                      const off = size.soldOut || held;
                      return (
                        <Pressable
                          key={size.variantId}
                          accessibilityRole="radio"
                          accessibilityLabel={
                            size.soldOut
                              ? t('card.sizeSoldOut', { size: size.label })
                              : held
                                ? t('sizesSheet.sizeInBag', { size: size.label })
                                : t('card.selectSize', { size: size.label })
                          }
                          accessibilityState={{ checked: on && !off, disabled: off }}
                          disabled={off}
                          onPress={() => setPicked((current) => ({ ...current, [piece.id]: size.variantId }))}
                          style={[
                            styles.chip,
                            on && !off ? styles.chipOn : null,
                            size.soldOut ? styles.chipOut : null,
                            held ? styles.chipHeld : null,
                          ]}
                        >
                          <NativeText
                            style={[
                              styles.chipText,
                              on && !off ? styles.chipTextOn : null,
                              size.soldOut ? styles.chipTextOut : null,
                              held ? styles.chipTextHeld : null,
                            ]}
                          >
                            {size.label}
                          </NativeText>
                          {held ? <NativeText style={styles.heldNote}>{t('sizesSheet.inBag')}</NativeText> : null}
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>
            );
          })}
        </ScrollView>
        <Button label={label} disabled={!variantIds} onPress={add} />
        <Pressable accessibilityRole="button" onPress={close} style={styles.cancel}>
          <Text variant="label">{t('sizesSheet.cancel')}</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

// On the shared sheet: insets 16, the title 11 below the grabber, 12 between rows, 24 at the bottom.
// Size chips as on the bag's design: 8 corners, a 1dp grey border, picked in tint with a 2dp navy
// ring, sold out dashed and struck; a size in the bag greyed with its note under the size.
// Dark: chips #1A1512 with a #4A3F37 border; picked #241D19 with an amber ring and a paper label.
const useStyles = makeStyles((c) => ({
  content: { flexShrink: 1, paddingTop: 11, paddingHorizontal: 16, paddingBottom: 24, gap: 12 },
  list: { flexGrow: 0, flexShrink: 1 },
  listContent: { gap: 14 },
  row: { flexDirection: 'row', gap: 12 },
  photo: { width: 48, height: 64, borderRadius: radii.md, backgroundColor: c.cardPlaceholder },
  rowText: { flex: 1, gap: 8 },
  pieceTitle: { ...typography.label, color: c.textPrimary },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minWidth: 40,
    minHeight: 36,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.size,
    borderWidth: 1,
    borderColor: c.chipBorder,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { borderWidth: 2, borderColor: c.brand, backgroundColor: c.brandSoft },
  chipOut: { borderStyle: 'dashed' },
  chipHeld: { backgroundColor: c.surface },
  chipText: { color: c.textPrimary, fontFamily: fontFamily.regular, fontSize: 14 },
  chipTextOn: { color: c.textBrand, fontFamily: fontFamily.bold },
  chipTextOut: { color: c.placeholder, textDecorationLine: 'line-through' },
  chipTextHeld: { color: c.textTertiary },
  heldNote: { ...typography.fine, color: c.textTertiary },
  cancel: { minHeight: MIN_TOUCH_TARGET_DP, alignItems: 'center', justifyContent: 'center' },
}));
