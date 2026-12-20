import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, photoUrls, sizeOptions, type CardProduct } from '../../../ui';

export interface SizesSheetProps {
  /** The chosen pieces that come in more than one size; null hides the sheet. */
  pieces: readonly CardProduct[] | null;
  /** How many pieces go in the bag in all, these and the one-size ones. */
  total: number;
  onCancel: () => void;
  /** Every piece here has a size: variant ids, one per piece. */
  onAdd: (variantIds: string[]) => void;
}

/**
 * Pick sizes (decided 2026-12-17; there is no design screen): before a closet's chosen pieces go
 * in the bag, each that comes in more than one size gets one picked, with the card's size chips.
 */
export function SizesSheet({ pieces, total, onCancel, onAdd }: SizesSheetProps) {
  const { t } = useTranslation();
  const [picked, setPicked] = useState<Record<string, string>>({});
  const shown = pieces ?? [];
  const ready = shown.every((piece) => picked[piece.id]);

  function close(): void {
    setPicked({});
    onCancel();
  }

  return (
    <Modal visible={pieces !== null} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable
          style={styles.scrim}
          onPress={close}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.grabber} />
          <NativeText style={styles.title} accessibilityRole="header">
            {t('closetDetail.sizes.title')}
          </NativeText>
          <NativeText style={styles.body}>{t('closetDetail.sizes.body')}</NativeText>
          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {shown.map((piece) => {
              const photo = photoUrls(piece)[0];
              return (
                <View key={piece.id} style={styles.row}>
                  {photo ? (
                    <Image source={{ uri: photo }} contentFit="cover" style={styles.photo} />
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
                      accessibilityLabel={t('closetDetail.sizes.for', { title: piece.title })}
                    >
                      {sizeOptions(piece).map((size) => {
                        const on = picked[piece.id] === size.variantId;
                        return (
                          <Pressable
                            key={size.variantId}
                            accessibilityRole="radio"
                            accessibilityLabel={
                              size.soldOut
                                ? t('card.sizeSoldOut', { size: size.label })
                                : t('card.selectSize', { size: size.label })
                            }
                            accessibilityState={{ checked: on, disabled: size.soldOut }}
                            disabled={size.soldOut}
                            onPress={() => setPicked((current) => ({ ...current, [piece.id]: size.variantId }))}
                            style={[styles.chip, on ? styles.chipOn : null, size.soldOut ? styles.chipOut : null]}
                          >
                            <NativeText style={[styles.chipText, on ? styles.chipTextOn : null]}>
                              {size.label}
                            </NativeText>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>
                </View>
              );
            })}
          </ScrollView>
          <Button
            label={t('closetDetail.sizes.add', { count: total })}
            disabled={!ready}
            onPress={() => {
              const variants = shown.map((piece) => picked[piece.id]!);
              setPicked({});
              onAdd(variants);
            }}
          />
          <Pressable accessibilityRole="button" onPress={close} style={styles.cancel}>
            <NativeText style={styles.cancelText}>{t('closetDetail.sizes.cancel')}</NativeText>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

// Like New closet's sheet: 20 top corners, padded 8 16 24, a 40 by 4 grabber; size chips as on
// the bag's design (36 high, 8 corners), navy ring when picked.
const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(17, 17, 17, 0.5)' },
  sheet: {
    maxHeight: '85%',
    backgroundColor: colors.background,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 12,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 999, backgroundColor: colors.sheetHandle },
  title: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 19 },
  body: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 14 },
  list: { flexGrow: 0 },
  listContent: { gap: 14 },
  row: { flexDirection: 'row', gap: 12 },
  photo: { width: 48, height: 64, borderRadius: 12, backgroundColor: colors.surface },
  rowText: { flex: 1, gap: 8 },
  pieceTitle: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    minWidth: 40,
    minHeight: 36,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.borderButton,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipOn: { borderWidth: 2, borderColor: colors.brand, backgroundColor: colors.brandSoft },
  chipOut: { opacity: 0.45, borderStyle: 'dashed' },
  chipText: { color: colors.textPrimary, fontFamily: fontFamily.regular, fontSize: 13 },
  chipTextOn: { color: colors.brand, fontFamily: fontFamily.bold },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
});
