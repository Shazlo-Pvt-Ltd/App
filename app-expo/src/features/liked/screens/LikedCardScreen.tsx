import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { useSessionState } from '../../../session/SessionProvider';
import { bagActionFor, Button, colors, FlippableProductCard, fontFamily, Text } from '../../../ui';
import { useLikedCard, type LikedCardProduct } from '../api/likedCard';

export interface LikedCardScreenProps {
  productId: string;
  onBack: () => void;
  onJoin: () => void;
  /** Adds one of a size to the bag; never rejects, and says what to tell the person. */
  onAddToBag: (variantId: string) => Promise<{ ok: boolean; message: string }>;
  /** The sections on the back of the card (the products feature's, given by the route). */
  renderDetails: (productId: string) => ReactNode;
  /** Opens Save to closet (the closets feature's, given by the route); resolves when it closes. */
  onSaveToCloset: (product: LikedCardProduct) => Promise<{ saved: boolean; message: string | null }>;
  /** The bar's title and back label; Liked Stuff's unless given (a product opened from its link). */
  heading?: { title: string; back: string };
}

const BACK_ICON_DP = 24;
const BAG_ICON_DP = 18;
const NOTICE_MS = 3_000;

/**
 * A liked piece on its own (design screen "LikedCard", "Card from Liked Stuff"): the product
 * card, which turns over for its details, Add to closet (P4b) and Add to bag for the size picked
 * on it. Left out on purpose: Size guide (as on Discover). A piece sold on the label's own site
 * gets "Buy on the label's site" instead.
 */
export function LikedCardScreen({
  productId,
  onBack,
  onJoin,
  onAddToBag,
  renderDetails,
  onSaveToCloset,
  heading,
}: LikedCardScreenProps) {
  const { t } = useTranslation();
  const state = useLikedCard(productId);
  const isCustomer = useSessionState().status === 'customer';
  const [pickedVariantId, setPickedVariantId] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function onBuy(product: LikedCardProduct): void {
    const action = bagActionFor(product, pickedVariantId);
    if (action.kind === 'external') {
      void Linking.openURL(action.url).catch(() => undefined);
      return;
    }
    if (!isCustomer) {
      onJoin();
      return;
    }
    if (action.kind === 'sold_out') return setNotice(t('liked.soldOut'));
    if (action.kind === 'pick_size') return setNotice(t('liked.pickSize'));
    setAdding(true);
    void onAddToBag(action.variantId).then((result) => {
      setAdding(false);
      setNotice(result.message);
    });
  }

  function body() {
    switch (state.kind) {
      case 'loading':
        return <View style={styles.placeholder} testID="liked-card-loading" />;
      case 'failed':
      case 'gone':
        return (
          <View style={styles.message}>
            <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
              {t(state.kind === 'gone' ? 'liked.gone' : 'liked.cardFailed')}
            </Text>
            {state.kind === 'failed' ? (
              <Button label={t('liked.tryAgain')} variant="secondary" onPress={state.retry} />
            ) : null}
          </View>
        );
      case 'ready': {
        const { product } = state;
        const external = !product.buyable && Boolean(product.externalUrl);
        const label = t(external ? 'liked.buyOnSite' : 'card.addToBag');
        return (
          <>
            <View style={styles.cardArea}>
              <FlippableProductCard
                product={product}
                pickedVariantId={pickedVariantId}
                onPickSize={setPickedVariantId}
                flipped={flipped}
                onFlip={setFlipped}
                details={renderDetails(product.id)}
              />
            </View>
            <View style={styles.actions}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('liked.addToCloset')}
                disabled={adding}
                onPress={() => {
                  if (!isCustomer) return onJoin();
                  void onSaveToCloset(product).then((result) => {
                    if (result.message) setNotice(result.message);
                  });
                }}
                style={({ pressed }) => [styles.closet, pressed ? styles.pressed : null]}
              >
                <Ionicons name="bookmark-outline" size={BAG_ICON_DP} color={colors.textPrimary} />
                <NativeText style={styles.closetText}>{t('liked.addToCloset')}</NativeText>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ busy: adding, disabled: adding }}
                disabled={adding}
                onPress={() => onBuy(product)}
                style={({ pressed }) => [styles.buy, pressed ? styles.pressed : null]}
              >
                {adding ? (
                  <ActivityIndicator color={colors.textOnBrand} />
                ) : (
                  <>
                    <Ionicons
                      name={external ? 'open-outline' : 'bag-outline'}
                      size={BAG_ICON_DP}
                      color={colors.textOnBrand}
                    />
                    <NativeText style={styles.buyText}>{label}</NativeText>
                  </>
                )}
              </Pressable>
            </View>
          </>
        );
      }
    }
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={heading?.back ?? t('liked.backTo')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <NativeText style={styles.barTitle} accessibilityRole="header">
          {heading?.title ?? t('liked.title')}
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

// Exactly as in the screen: the bar 60 high, padded 8 12 0 4, title 17/600; 12 below it; the card
// padded 0 16; the button row padded 14 16 12, the button 50 high with 14 corners, 15/600.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  bar: {
    height: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingTop: 8,
    paddingRight: 12,
    paddingLeft: 4,
    marginBottom: 12,
  },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  barTitle: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 17 },
  cardArea: { flex: 1, paddingHorizontal: 16 },
  placeholder: {
    flex: 1,
    marginHorizontal: 16,
    marginBottom: 76,
    borderRadius: 22,
    backgroundColor: colors.cardPlaceholder,
  },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 14, paddingHorizontal: 16, paddingBottom: 12 },
  buy: {
    flex: 1,
    minHeight: 50,
    borderRadius: 14,
    backgroundColor: colors.brand,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  pressed: { opacity: 0.85 },
  buyText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 15 },
  // Add to closet, as in the screen: outlined beside Add to bag, sharing the row, 50 high.
  closet: {
    flex: 1,
    minHeight: 50,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderButton,
    backgroundColor: colors.background,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  closetText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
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
