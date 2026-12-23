import { useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import {
  Button,
  FlippableProductCard,
  makeStyles,
  radii,
  ScreenHeader,
  sizeOptions,
  Text,
  type CardFace,
} from '../../../ui';
import { useBag, useBagChanges, type BagLine } from '../api/bag';
import { useBagCard } from '../api/bagCard';
import { useAddToBag } from '../hooks/useAddToBag';

export interface BagCardScreenProps {
  lineId: string;
  onBack: () => void;
  /** The sections on the back of the card (the products feature's, given by the route). */
  renderDetails: (productId: string) => ReactNode;
  /** Opens Save to closet for the line's piece (the closets feature's, given by the route). */
  onMoveToCloset?: (line: BagLine) => Promise<{ saved: boolean }>;
  /** The side the card opens on: the size guide when a bag line's Size guide opened it. */
  initialFace?: CardFace;
}

const NOTICE_MS = 3_000;

/**
 * A piece in the bag on its own card (S-30): the product card with the short photo, which turns
 * over to its details (S-12) and to its size guide (S-13), then Move to closet and Remove.
 *
 * No size is chosen on the card, as in the design: the line's own size is changed in My Bag.
 * Picking a size here offers to add it as a line of its own, or says the bag already holds it
 * (decided 2026-12-17; not in the design). Move to closet (P4b) saves the piece to a closet, then
 * takes it out of the bag.
 */
export function BagCardScreen({ lineId, onBack, renderDetails, onMoveToCloset, initialFace }: BagCardScreenProps) {
  const styles = useStyles();
  const { t } = useTranslation();
  const { state: bag } = useBag();
  /** The line being removed from this card: it stays on screen until the screen goes back. */
  const [leaving, setLeaving] = useState<BagLine | null>(null);
  const line =
    (bag.kind === 'ready' ? bag.bag.lines.find((candidate) => candidate.id === lineId) : undefined) ??
    leaving ??
    undefined;

  function body() {
    if (bag.kind === 'loading') return <View style={styles.placeholder} testID="bag-card-loading" />;
    if (bag.kind === 'failed')
      return <Message text={t('bag.loadFailed')} action={{ label: t('bag.tryAgain'), onPress: bag.retry }} />;
    if (!line)
      return <Message text={t('bagCard.notInBag')} action={{ label: t('bagCard.backToBag'), onPress: onBack }} />;
    const inBag = bag.kind === 'ready' ? bag.bag.lines.map((candidate) => candidate.variant.id) : [];
    return (
      <LineCard
        line={line}
        variantsInBag={inBag}
        initialFace={initialFace}
        onRemoving={() => setLeaving(line)}
        onRemoved={onBack}
        onStayed={() => setLeaving(null)}
        renderDetails={renderDetails}
        onMoveToCloset={onMoveToCloset}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']} testID="bag-card-screen">
      <ScreenHeader title={t('bag.title')} titleVariant="cardTitle" onBack={onBack} />
      {body()}
    </SafeAreaView>
  );
}

function LineCard({
  line,
  variantsInBag,
  initialFace,
  onRemoving,
  onRemoved,
  onStayed,
  renderDetails,
  onMoveToCloset,
}: {
  line: BagLine;
  /** The sizes the bag holds now, of any piece: one of them is not added again from here. */
  variantsInBag: readonly string[];
  initialFace?: CardFace;
  /** Before Core is asked: Core's answer takes the line out of the bag before the screen goes back. */
  onRemoving: () => void;
  onRemoved: () => void;
  /** Core refused: the line is still in the bag. */
  onStayed: () => void;
  renderDetails: (productId: string) => ReactNode;
  onMoveToCloset?: (line: BagLine) => Promise<{ saved: boolean }>;
}) {
  const styles = useStyles();
  const { t } = useTranslation();
  const card = useBagCard(line.product.id);
  const changes = useBagChanges();
  const addToBag = useAddToBag();
  const [face, setFace] = useState<CardFace>(initialFace ?? 'front');
  const [removing, setRemoving] = useState(false);
  /** A size picked on the card, to add as a line of its own. None is picked at first. */
  const [picked, setPicked] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function onRemove(): void {
    setRemoving(true);
    onRemoving();
    changes.remove(line.id).then(onRemoved, (error: unknown) => {
      setRemoving(false);
      onStayed();
      const offline = (error as Partial<AppError> | null)?.kind === 'network';
      setNotice(t(offline ? 'bag.changeOffline' : 'bag.changeFailed'));
    });
  }

  function onAdd(variantId: string, size: string): void {
    setAdding(true);
    void addToBag(variantId).then((result) => {
      setAdding(false);
      if (result.ok) setPicked(null);
      setNotice(result.ok ? t('bagCard.sizeAdded', { size }) : result.message);
    });
  }

  if (card.kind === 'loading') return <View style={styles.placeholder} testID="bag-card-loading" />;
  if (card.kind === 'failed')
    return <Message text={t('bagCard.loadFailed')} action={{ label: t('bag.tryAgain'), onPress: card.retry }} />;

  const option =
    card.kind === 'ready' && card.product.buyable
      ? sizeOptions(card.product).find((size) => size.variantId === picked)
      : undefined;

  return (
    <>
      <View style={styles.cardArea} testID="bag-card">
        {card.kind === 'gone' ? (
          <View style={styles.gone}>
            <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
              {t('bagCard.gone')}
            </Text>
          </View>
        ) : (
          <FlippableProductCard
            product={card.product}
            pickedVariantId={picked}
            onPickSize={setPicked}
            face={face}
            onFace={setFace}
            details={renderDetails(card.product.id)}
            // Nothing is swiped here: the button below adds the size.
            sizeHint={false}
            photoLayout="short"
          />
        )}
      </View>
      <View style={styles.actions}>
        {option ? (
          <AddSize
            option={option}
            inBag={variantsInBag.includes(option.variantId)}
            busy={adding}
            locked={removing}
            onAdd={onAdd}
          />
        ) : onMoveToCloset ? (
          <Button
            label={t('bagCard.move')}
            variant="secondary"
            size="xsmall"
            icon="bookmark"
            disabled={removing || adding}
            // Saved to a closet first; only then out of the bag, as Remove does.
            onPress={() => void onMoveToCloset(line).then((result) => result.saved && onRemove())}
            style={styles.action}
          />
        ) : null}
        <Button
          label={t('bagCard.remove')}
          variant="secondary"
          size="xsmall"
          busy={removing}
          disabled={adding}
          onPress={onRemove}
          style={styles.action}
        />
      </View>
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite" testID="bag-card-notice">
          <Text variant="caption" color="toastText" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </>
  );
}

/**
 * In Move to closet's place while another size is picked: adds it as a line of its own, or says
 * the bag already holds it (a line's size changes in My Bag).
 */
function AddSize({
  option,
  inBag,
  busy,
  locked,
  onAdd,
}: {
  option: { variantId: string; label: string };
  inBag: boolean;
  busy: boolean;
  locked: boolean;
  onAdd: (variantId: string, size: string) => void;
}) {
  const styles = useStyles();
  const { t } = useTranslation();
  return (
    <Button
      label={t(inBag ? 'bagCard.sizeInBag' : 'bagCard.addSize', { size: option.label })}
      variant={inBag ? 'blocked' : 'primary'}
      size="xsmall"
      busy={busy}
      disabled={locked}
      onPress={() => onAdd(option.variantId, option.label)}
      style={styles.action}
    />
  );
}

function Message({ text, action }: { text: string; action: { label: string; onPress: () => void } }) {
  const styles = useStyles();
  return (
    <View style={styles.message}>
      <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      <Button label={action.label} variant="secondary" onPress={action.onPress} />
    </View>
  );
}

// As in the screen: the card 358 wide, at most 624 high, 16 below the header; the two outline
// buttons 174 x 46, 10 apart, 15 below the card. Dark (S-30): the page #0E0B09, the card front as
// in light, the outline buttons #1A1512 in #4A3F37, the toast warm grey at 96% with paper text.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  cardArea: { flex: 1, maxHeight: 624, marginTop: 16, paddingHorizontal: 16 },
  gone: {
    flex: 1,
    justifyContent: 'center',
    borderRadius: radii.xl,
    backgroundColor: c.cardPlaceholder,
    padding: 24,
  },
  placeholder: {
    flex: 1,
    maxHeight: 624,
    marginTop: 16,
    marginHorizontal: 16,
    marginBottom: 73,
    borderRadius: radii.xl,
    backgroundColor: c.cardPlaceholder,
  },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 15, paddingHorizontal: 16, paddingBottom: 12 },
  // Two to a row: 174 each on a 390 screen. The labels need more room than the button's own 30 a side.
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
