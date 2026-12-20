import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { Button, colors, FlippableProductCard, fontFamily, sizeOptions, Text } from '../../../ui';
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
}

const BACK_ICON_DP = 24;
const NOTICE_MS = 3_000;

/**
 * A piece in the bag on its own card (design screen "CardView", "Card from bag"): the product card,
 * which turns over for its details, showing the size that is in the bag, and Remove.
 *
 * The line's own size is not changed here (the bag's sizes are read-only, decided 2026-12-16).
 * Picking another size offers to add it as a line of its own, for two sizes of one piece (decided
 * 2026-12-17; not in the design). Move to closet (P4b) saves it to a closet, then takes it out of
 * the bag. Left out on purpose: Share and Size guide (as on Discover), the rating line.
 */
export function BagCardScreen({ lineId, onBack, renderDetails, onMoveToCloset }: BagCardScreenProps) {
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
        onRemoving={() => setLeaving(line)}
        onRemoved={onBack}
        onStayed={() => setLeaving(null)}
        renderDetails={renderDetails}
        onMoveToCloset={onMoveToCloset}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.bar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('bagCard.back')}
          onPress={onBack}
          style={styles.back}
        >
          <Ionicons name="chevron-back" size={BACK_ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <NativeText style={styles.barTitle} accessibilityRole="header">
          {t('bag.title')}
        </NativeText>
      </View>
      {body()}
    </SafeAreaView>
  );
}

function LineCard({
  line,
  variantsInBag,
  onRemoving,
  onRemoved,
  onStayed,
  renderDetails,
  onMoveToCloset,
}: {
  line: BagLine;
  /** The sizes the bag holds now, of any piece: one of them is not added again from here. */
  variantsInBag: readonly string[];
  /** Before Core is asked: Core's answer takes the line out of the bag before the screen goes back. */
  onRemoving: () => void;
  onRemoved: () => void;
  /** Core refused: the line is still in the bag. */
  onStayed: () => void;
  renderDetails: (productId: string) => ReactNode;
  onMoveToCloset?: (line: BagLine) => Promise<{ saved: boolean }>;
}) {
  const { t } = useTranslation();
  const card = useBagCard(line.product.id);
  const changes = useBagChanges();
  const addToBag = useAddToBag();
  const [flipped, setFlipped] = useState(false);
  const [removing, setRemoving] = useState(false);
  /** Another size picked on the card, to add as a line of its own. Null shows the line's size. */
  const [otherSize, setOtherSize] = useState<string | null>(null);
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
      if (result.ok) setOtherSize(null);
      setNotice(result.ok ? t('bagCard.sizeAdded', { size }) : result.message);
    });
  }

  if (card.kind === 'loading') return <View style={styles.placeholder} testID="bag-card-loading" />;
  if (card.kind === 'failed')
    return <Message text={t('bagCard.loadFailed')} action={{ label: t('bag.tryAgain'), onPress: card.retry }} />;

  return (
    <>
      <View style={styles.cardArea}>
        {card.kind === 'gone' ? (
          <View style={styles.gone}>
            <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
              {t('bagCard.gone')}
            </Text>
          </View>
        ) : (
          <FlippableProductCard
            product={card.product}
            pickedVariantId={otherSize ?? line.variant.id}
            // The line's own size stays as it is; another size is offered as a line of its own.
            onPickSize={(variantId) => setOtherSize(variantId === line.variant.id ? null : variantId)}
            flipped={flipped}
            onFlip={setFlipped}
            details={renderDetails(card.product.id)}
            // Nothing is swiped here: the button below adds the size.
            sizeHint={false}
          />
        )}
      </View>
      <View style={styles.actions}>
        {onMoveToCloset ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('bagCard.move')}
            disabled={removing || adding}
            // Saved to a closet first; only then out of the bag, as Remove does.
            onPress={() => void onMoveToCloset(line).then((result) => result.saved && onRemove())}
            style={({ pressed }) => [styles.remove, styles.moveButton, pressed ? styles.pressed : null]}
          >
            <Ionicons name="bookmark-outline" size={18} color={colors.textPrimary} />
            <NativeText style={styles.removeText}>{t('bagCard.move')}</NativeText>
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('bagCard.remove')}
          accessibilityState={{ busy: removing, disabled: removing || adding }}
          disabled={removing || adding}
          onPress={onRemove}
          style={({ pressed }) => [styles.remove, pressed ? styles.pressed : null]}
        >
          {removing ? (
            <ActivityIndicator color={colors.textPrimary} />
          ) : (
            <NativeText style={styles.removeText}>{t('bagCard.remove')}</NativeText>
          )}
        </Pressable>
        {card.kind === 'ready' ? (
          <AddSize
            option={sizeOptions(card.product).find((size) => size.variantId === otherSize)}
            buyable={card.product.buyable}
            inBag={otherSize !== null && variantsInBag.includes(otherSize)}
            busy={adding}
            locked={removing}
            onAdd={onAdd}
          />
        ) : null}
      </View>
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="textOnBrand" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </>
  );
}

/** The navy button beside Remove, once another size is picked. */
function AddSize({
  option,
  buyable,
  inBag,
  busy,
  locked,
  onAdd,
}: {
  option: { variantId: string; label: string } | undefined;
  buyable: boolean;
  /** Already a line of the bag: its quantity is changed in My Bag. */
  inBag: boolean;
  busy: boolean;
  locked: boolean;
  onAdd: (variantId: string, size: string) => void;
}) {
  const { t } = useTranslation();
  if (!option || !buyable) return null;
  const label = t(inBag ? 'bagCard.sizeInBag' : 'bagCard.addSize', { size: option.label });
  const disabled = inBag || busy || locked;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled }}
      disabled={disabled}
      onPress={() => onAdd(option.variantId, option.label)}
      style={({ pressed }) => [styles.add, inBag ? styles.addInBag : null, pressed ? styles.pressed : null]}
    >
      {busy ? (
        <ActivityIndicator color={colors.textOnBrand} />
      ) : (
        <NativeText style={[styles.addText, inBag ? styles.addTextInBag : null]} numberOfLines={1}>
          {label}
        </NativeText>
      )}
    </Pressable>
  );
}

function Message({ text, action }: { text: string; action: { label: string; onPress: () => void } }) {
  return (
    <View style={styles.message}>
      <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      <Button label={action.label} variant="secondary" onPress={action.onPress} />
    </View>
  );
}

// Exactly as in the screen: the bar 60 high, padded 8 12 0 4, "My Bag" 17/600; 12 below it; the card
// padded 0 16; the action row padded 14 16 12, the outline button 48 high with 14 corners, 15/600.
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
  gone: { flex: 1, justifyContent: 'center', borderRadius: 22, backgroundColor: colors.cardPlaceholder, padding: 24 },
  placeholder: {
    flex: 1,
    marginHorizontal: 16,
    marginBottom: 74,
    borderRadius: 22,
    backgroundColor: colors.cardPlaceholder,
  },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 14, paddingHorizontal: 16, paddingBottom: 12 },
  remove: {
    flex: 1,
    minHeight: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderButton,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: 0.85 },
  moveButton: { flexDirection: 'row', gap: 8 },
  removeText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  // Not in the design: the primary button of the card screens (navy, 48 high, 14 corners).
  add: {
    flex: 1,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addInBag: { backgroundColor: colors.blockedFill },
  addText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 15 },
  addTextInBag: { color: colors.textSecondary },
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
