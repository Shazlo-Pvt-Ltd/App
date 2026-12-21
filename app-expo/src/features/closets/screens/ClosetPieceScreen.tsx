import { useEffect, useState, type ReactNode } from 'react';
import { Linking, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import {
  bagActionFor,
  Button,
  FlippableProductCard,
  makeStyles,
  radii,
  ScreenHeader,
  sizeOptions,
  Text,
  type CardFace,
} from '../../../ui';
import { useCloset, useClosetChanges } from '../api/closet';
import { canEdit, myRole, pieceCardSize } from '../domain/closetDetail';

export interface ClosetPieceScreenProps {
  closetId: string;
  productId: string;
  onBack: () => void;
  /** Adds one of this size to the bag (the cart feature's, given by the route). */
  addVariant: (variantId: string) => Promise<{ ok: boolean; message: string }>;
  /** It went in the bag: the route goes to it (S-28). */
  onAddedToBag: () => void;
  /** The sizes already in the person's bag (the cart feature's, given by the route). One piece per size. */
  bagVariantIds: ReadonlySet<string>;
  /** The sections on the back of the card (the products feature's, given by the route). */
  renderDetails: (productId: string) => ReactNode;
}

const NOTICE_MS = 3_000;
/** The card sits 16 below the header (y72), the buttons 15 below the card, 46 high. */
const CARD_TOP_DP = 16;
const BUTTONS_GAP_DP = 15;
const BUTTONS_DP = 46;
const BOTTOM_DP = 15;

/**
 * A piece in a closet on its own card (S-25): the card with its short photo over a dark base, which
 * turns over for its details (S-12) or its size guide (S-13), with its sizes to pick, Share, Remove
 * (owners and editors) and Add to bag, which goes on to the bag. The bag holds one piece per size, so
 * a size already in it is refused. A piece sold on the label's own site gets "Buy on the label's
 * site", as on Liked.
 *
 * The design draws the tab bar under the card; this page stays a pushed page without it, and keeps
 * the card's dark segments and icons (both the plan's defaults).
 */
export function ClosetPieceScreen({
  closetId,
  productId,
  onBack,
  addVariant,
  onAddedToBag,
  bagVariantIds,
  renderDetails,
}: ClosetPieceScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const { state } = useCloset(closetId);
  const changes = useClosetChanges();
  const { width } = useWindowDimensions();
  const [picked, setPicked] = useState<string | null>(null);
  const [face, setFace] = useState<CardFace>('front');
  const [busy, setBusy] = useState<'add' | 'remove' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The height the card can have once the header and the buttons are placed; null until measured.
  const [room, setRoom] = useState<number | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const closet = state.kind === 'ready' ? state.closet : null;
  const product = closet?.entries.find((entry) => entry.product.id === productId)?.product ?? null;
  const editor = closet && state.kind === 'ready' ? canEdit(myRole(closet.members, state.meId)) : false;
  const card = pieceCardSize(width, room);

  function add(): void {
    if (!product) return;
    const action = bagActionFor(product, picked);
    if (action.kind === 'external') {
      void Linking.openURL(action.url).catch(() => undefined);
      return;
    }
    if (action.kind === 'sold_out') return setNotice(t('closetPiece.soldOut'));
    if (action.kind === 'pick_size') return setNotice(t('closetPiece.pickSize'));
    if (bagVariantIds.has(action.variantId)) {
      const size = sizeOptions(product).find((option) => option.variantId === action.variantId);
      return setNotice(
        size
          ? t('closetDetail.alreadyInBag', { size: size.label, title: product.title })
          : t('closetDetail.alreadyInBagOneSize', { title: product.title }),
      );
    }
    setBusy('add');
    void addVariant(action.variantId).then((result) => {
      setBusy(null);
      if (result.ok) onAddedToBag();
      else setNotice(result.message);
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
          <Text color="textSecondary" style={styles.centered}>
            {t(state.offline ? 'closetDetail.offline' : 'closetDetail.loadFailed')}
          </Text>
          <Button label={t('closetDetail.tryAgain')} variant="secondary" onPress={state.retry} />
        </View>
      );
    }
    if (!product) {
      return (
        <View style={styles.message}>
          <Text color="textSecondary" style={styles.centered}>
            {t(state.kind === 'gone' ? 'closetDetail.gone' : 'closetPiece.gone')}
          </Text>
        </View>
      );
    }
    const external = !product.buyable && Boolean(product.externalUrl);
    return (
      <View
        style={styles.stage}
        onLayout={(event) =>
          setRoom(event.nativeEvent.layout.height - CARD_TOP_DP - BUTTONS_GAP_DP - BUTTONS_DP - BOTTOM_DP)
        }
      >
        <View style={{ width: card.width, height: card.height }} testID="closet-piece-card">
          <FlippableProductCard
            product={product}
            pickedVariantId={picked}
            onPickSize={setPicked}
            face={face}
            onFace={setFace}
            details={renderDetails(product.id)}
            sizeHint={false}
            photoLayout="short"
          />
        </View>
        <View style={[styles.actions, { width: card.width }]}>
          {editor ? (
            <Button
              label={t('closetPiece.remove')}
              variant="secondary"
              size="xsmall"
              icon="x"
              busy={busy === 'remove'}
              disabled={busy !== null}
              onPress={remove}
              style={styles.action}
            />
          ) : null}
          <Button
            label={t(external ? 'closetPiece.buyOnSite' : 'closetPiece.addToBag')}
            size="xsmall"
            icon={external ? 'open-outline' : 'bag'}
            busy={busy === 'add'}
            disabled={busy !== null}
            onPress={add}
            style={styles.action}
          />
        </View>
      </View>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={closet?.name ?? ''} onBack={onBack} titleVariant="cardTitle" />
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

// As in S-25: the closet name 18/600 at x46 y22 with the back box at (8,16); the card 358 by 624 at
// y72, 16 from the sides, smaller and the same shape where the screen is shorter; 15 below it the two
// 46-high buttons, 10 apart, Remove outlined and Add to bag navy.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  stage: { flex: 1, alignItems: 'center', paddingTop: CARD_TOP_DP },
  actions: { flexDirection: 'row', gap: 10, marginTop: BUTTONS_GAP_DP },
  action: { flex: 1, paddingHorizontal: 12 },
  placeholder: {
    flex: 1,
    marginTop: CARD_TOP_DP,
    marginHorizontal: 16,
    marginBottom: BUTTONS_GAP_DP + BUTTONS_DP + BOTTOM_DP,
    borderRadius: radii.xl,
    backgroundColor: c.surface,
  },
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
