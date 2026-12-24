import { useEffect, useState, type ReactNode } from 'react';
import { Linking, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { useSessionState } from '../../../session/SessionProvider';
import {
  bagActionFor,
  Button,
  FlippableProductCard,
  makeStyles,
  radii,
  ScreenHeader,
  Text,
  type CardFace,
} from '../../../ui';
import { useLikedCard, type LikedCardProduct } from '../api/likedCard';

export interface LikedCardScreenProps {
  productId: string;
  onBack: () => void;
  /** Opens the Join sheet: a guest cannot save to a closet or add to the bag. */
  onJoin: () => void;
  /** Adds one of a size to the bag; never rejects, and says what to tell the person. */
  onAddToBag: (variantId: string) => Promise<{ ok: boolean; message: string }>;
  /** The sections on the back of the card (the products feature's, given by the route). */
  renderDetails: (productId: string) => ReactNode;
  /** Opens Save to closet (the closets feature's, given by the route); resolves when it closes. */
  onSaveToCloset: (product: LikedCardProduct) => Promise<{ saved: boolean; message: string | null }>;
  /** The header's title: Liked Stuff unless given ("Product" for a product opened from its link). */
  title?: string;
}

const NOTICE_MS = 3_000;

/**
 * A liked piece on its own card, opened from Liked Stuff, and a shared product opened from its link.
 * The design has no board of its own for it, so it follows the other single cards (S-25, S-30).
 *
 * The card offers Share when Core gives a link, turns over for its details (S-12) and, when the
 * piece has a size chart, to its Size guide (S-13). Under it: Add to closet, and Add to bag for the
 * size picked on the card. A piece sold on the label's own site gets "Buy on the label's site".
 */
export function LikedCardScreen({
  productId,
  onBack,
  onJoin,
  onAddToBag,
  renderDetails,
  onSaveToCloset,
  title,
}: LikedCardScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const state = useLikedCard(productId);
  const isCustomer = useSessionState().status === 'customer';
  const [pickedVariantId, setPickedVariantId] = useState<string | null>(null);
  const [face, setFace] = useState<CardFace>('front');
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

  function onCloset(product: LikedCardProduct): void {
    if (!isCustomer) return onJoin();
    void onSaveToCloset(product).then((result) => {
      if (result.message) setNotice(result.message);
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
        const external = bagActionFor(product, pickedVariantId).kind === 'external';
        return (
          <>
            <View style={styles.cardArea} testID="liked-card-area">
              <FlippableProductCard
                product={product}
                pickedVariantId={pickedVariantId}
                onPickSize={setPickedVariantId}
                face={face}
                onFace={setFace}
                details={renderDetails(product.id)}
              />
            </View>
            <View style={styles.actions}>
              <Button
                label={t('liked.addToCloset')}
                variant="secondary"
                size="xsmall"
                icon="bookmark"
                disabled={adding}
                onPress={() => onCloset(product)}
                style={styles.action}
              />
              <Button
                label={t(external ? 'liked.buyOnSite' : 'card.addToBag')}
                size="xsmall"
                icon={external ? 'open-outline' : 'bag'}
                busy={adding}
                onPress={() => onBuy(product)}
                style={styles.action}
              />
            </View>
          </>
        );
      }
    }
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={title ?? t('liked.title')} onBack={onBack} titleVariant="cardTitle" />
      {body()}
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="toastText" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

// As the single cards of S-25 and S-30: the header's 40 back box at (8,16) with the title 18/600 at
// x46; the card 16 below it, 16 from the sides; the two buttons 15 below the card, 46 high and
// 10 apart, and 15 from the bottom.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  cardArea: { flex: 1, marginTop: 16, paddingHorizontal: 16 },
  placeholder: {
    flex: 1,
    marginTop: 16,
    marginHorizontal: 16,
    marginBottom: 76,
    borderRadius: radii.xl,
    backgroundColor: c.cardPlaceholder,
  },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 15, paddingHorizontal: 16, paddingBottom: 15 },
  // Two share a row, so each keeps 12 at its sides rather than the button's 30.
  action: { flex: 1, paddingHorizontal: 12 },
  message: { flex: 1, justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 88,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: c.toast,
  },
}));
