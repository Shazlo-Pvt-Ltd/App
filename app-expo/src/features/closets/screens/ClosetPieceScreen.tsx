import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { bagActionFor, Button, colors, FlippableProductCard, fontFamily, Text } from '../../../ui';
import { useCloset, useClosetChanges } from '../api/closet';
import { canEdit, myRole } from '../domain/closetDetail';

export interface ClosetPieceScreenProps {
  closetId: string;
  productId: string;
  onBack: () => void;
  /** Adds one of this size to the bag (the cart feature's, given by the route). */
  addVariant: (variantId: string) => Promise<{ ok: boolean; message: string }>;
  /** The sections on the back of the card (the products feature's, given by the route). */
  renderDetails: (productId: string) => ReactNode;
}

const BACK_ICON_DP = 24;
const BUTTON_ICON_DP = 20;
const NOTICE_MS = 3_000;

/**
 * A piece in a closet on its own card (design screen "ClosetCard"): the card, which turns over
 * for its details, with its sizes to pick, Share, Remove (owners and editors) and Add to bag.
 * A piece sold on the label's own site gets "Buy on the label's site", as on Liked.
 *
 * Left out as elsewhere: the Size guide link and the rating line.
 */
export function ClosetPieceScreen({ closetId, productId, onBack, addVariant, renderDetails }: ClosetPieceScreenProps) {
  const { t } = useTranslation();
  const { state } = useCloset(closetId);
  const changes = useClosetChanges();
  const [picked, setPicked] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [busy, setBusy] = useState<'add' | 'remove' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const closet = state.kind === 'ready' ? state.closet : null;
  const product = closet?.entries.find((entry) => entry.product.id === productId)?.product ?? null;
  const editor = closet && state.kind === 'ready' ? canEdit(myRole(closet.members, state.meId)) : false;

  function add(): void {
    if (!product) return;
    const action = bagActionFor(product, picked);
    if (action.kind === 'external') {
      void Linking.openURL(action.url).catch(() => undefined);
      return;
    }
    if (action.kind === 'sold_out') return setNotice(t('closetPiece.soldOut'));
    if (action.kind === 'pick_size') return setNotice(t('closetPiece.pickSize'));
    setBusy('add');
    void addVariant(action.variantId).then((result) => {
      setBusy(null);
      setNotice(result.message);
    });
  }

  function remove(): void {
    setBusy('remove');
    changes.remove(closetId, productId).then(onBack, (error: AppError) => {
      setBusy(null);
      setNotice(
        t(
          error.kind === 'network'
            ? 'closetDetail.removeOffline'
            : error.code === 'closet_read_only'
              ? 'closetDetail.readOnly'
              : 'closetDetail.removeFailed',
        ),
      );
    });
  }

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="closet-piece-loading" />;
    if (state.kind === 'failed') {
      return (
        <View style={styles.message}>
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'closetDetail.offline' : 'closetDetail.loadFailed')}
          </Text>
          <Button label={t('closetDetail.tryAgain')} variant="secondary" onPress={state.retry} />
        </View>
      );
    }
    if (!product) {
      return (
        <View style={styles.message}>
          <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
            {t(state.kind === 'gone' ? 'closetDetail.gone' : 'closetPiece.gone')}
          </Text>
        </View>
      );
    }
    const external = !product.buyable && Boolean(product.externalUrl);
    return (
      <>
        <View style={styles.cardArea}>
          <FlippableProductCard
            product={product}
            pickedVariantId={picked}
            onPickSize={setPicked}
            flipped={flipped}
            onFlip={setFlipped}
            details={renderDetails(product.id)}
            sizeHint={false}
          />
        </View>
        <View style={styles.actions}>
          {editor ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('closetPiece.remove')}
              accessibilityState={{ busy: busy === 'remove', disabled: busy !== null }}
              disabled={busy !== null}
              onPress={remove}
              style={({ pressed }) => [styles.button, styles.outline, pressed ? styles.pressed : null]}
            >
              {busy === 'remove' ? (
                <ActivityIndicator color={colors.textPrimary} />
              ) : (
                <>
                  <Ionicons name="close" size={BUTTON_ICON_DP} color={colors.textPrimary} />
                  <NativeText style={styles.outlineText}>{t('closetPiece.remove')}</NativeText>
                </>
              )}
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t(external ? 'closetPiece.buyOnSite' : 'closetPiece.addToBag')}
            accessibilityState={{ busy: busy === 'add', disabled: busy !== null }}
            disabled={busy !== null}
            onPress={add}
            style={({ pressed }) => [styles.button, styles.solid, pressed ? styles.pressed : null]}
          >
            {busy === 'add' ? (
              <ActivityIndicator color={colors.textOnBrand} />
            ) : (
              <>
                <Ionicons
                  name={external ? 'open-outline' : 'bag-outline'}
                  size={BUTTON_ICON_DP}
                  color={colors.textOnBrand}
                />
                <NativeText style={styles.solidText}>
                  {t(external ? 'closetPiece.buyOnSite' : 'closetPiece.addToBag')}
                </NativeText>
              </>
            )}
          </Pressable>
        </View>
      </>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetPiece.back', { name: closet?.name ?? t('closetDetail.title') })}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <NativeText style={styles.barTitle} numberOfLines={1}>
          {closet?.name ?? ''}
        </NativeText>
      </View>
      {body()}
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="textOnBrand" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

// As in the screen: the bar 60 high with a 44 back button and the closet name 17/600; the card
// padded 0 16; the two buttons side by side, 48 high, 14 corners, 15/600, Remove outlined and Add
// to bag navy.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  bar: { height: 60, flexDirection: 'row', alignItems: 'center', gap: 2, paddingTop: 8, paddingHorizontal: 4 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  barTitle: { flex: 1, color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 17 },
  cardArea: { flex: 1, paddingHorizontal: 16 },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 14, paddingHorizontal: 16, paddingBottom: 12 },
  button: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  outline: { borderWidth: 1, borderColor: colors.borderButton, backgroundColor: colors.background },
  solid: { backgroundColor: colors.brand },
  pressed: { opacity: 0.85 },
  outlineText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  solidText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 15 },
  placeholder: { flex: 1, marginHorizontal: 16, marginBottom: 74, borderRadius: 22, backgroundColor: colors.surface },
  message: { flex: 1, justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 88,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 17, 17, 0.86)',
  },
});
