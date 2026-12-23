import { useEffect, useRef, useState } from 'react';
import { FlatList, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, fontFamily, Icon, makeStyles, radii, Text } from '../../../ui';
import { useBag, useBagChanges, type BagLine } from '../api/bag';
import { useBagSizes, type BagSizeVariant, type LineSizes } from '../api/bagSizes';
import { useChangeLineSize } from '../api/changeSize';
import { BagItem } from '../components/BagItem';
import { buyableSubtotalPaise, otherSizesInBag, soldOutLines, unfixableSoldOutLines } from '../domain/bagLines';

export interface CartScreenProps {
  /** Raised by the route each time the tab comes into view; the bag is asked for again. */
  visit: number;
  onCheckout: () => void;
  onStartSwiping: () => void;
  /** Opens a bag line's own card. */
  onOpen: (lineId: string) => void;
  /** Opens a bag line's card on its size guide (S-13). */
  onSizeGuide?: (lineId: string) => void;
  /** Opens Save to closet for the line's piece (the closets feature's, given by the route). */
  onMoveToCloset?: (line: BagLine) => Promise<{ saved: boolean; count: number; name: string | null }>;
}

/**
 * A size change on its way: the line as Core had it, where it stood, its sizes (Core's bag stops
 * listing the line once it is taken out) and the size asked for.
 */
interface SizeChangeInFlight {
  line: BagLine;
  index: number;
  sizes: LineSizes;
  variant: BagSizeVariant;
}

const NOTICE_MS = 3_000;
const EMPTY_ICON_DP = 38;

/**
 * My Bag (S-28, S-29). Each line has a chip for every size of its piece; tapping another size
 * changes the line to it. A size sold out since it went into the bag holds checkout back until the
 * line has another size or is removed (change 8); the bar asks for a size, or, when a sold-out line
 * has no size left to pick, for that line to be removed.
 *
 * A removal shows at once and is undone, with the reason, if Core refuses (architecture section 8).
 * A size change shows the new size at once on the line, where it stands, until Core has answered
 * both of its calls; the line then moves to the bottom, where Core puts it (core-asks P1 #1). A
 * change that fails asks Core for the bag and its sizes again, since what Core holds after it may
 * not be what the cache last heard. The subtotal and the checkout total count only what can be
 * bought, summed here until Core has its own figure (core-asks P1 #2); while a change is on its
 * way both are dimmed, because they are not up to date yet.
 *
 * Each line has a stepper for how many of the size (decided 2026-12-22). The number changes at once.
 * One change of a line is sent at a time, and then the latest number asked for, so quick taps can
 * never reach Core in the wrong order.
 */
export function CartScreen({
  visit,
  onCheckout,
  onStartSwiping,
  onOpen,
  onSizeGuide,
  onMoveToCloset,
}: CartScreenProps) {
  const styles = useStyles();
  const { t } = useTranslation();
  const { state, refresh } = useBag();
  const { sizes, refresh: refreshSizes } = useBagSizes();
  const changes = useBagChanges();
  const changeLineSize = useChangeLineSize();
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  /** How many the person wants of a line, by line id, until Core has the latest number. */
  const [quantities, setQuantities] = useState<ReadonlyMap<string, number>>(new Map());
  /** The same numbers, for the request on its way to read the latest from. */
  const wanted = useRef(new Map<string, number>());
  const [sizeChange, setSizeChange] = useState<SizeChangeInFlight | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // The first visit is the queries' own first load.
  useEffect(() => {
    if (visit <= 1) return;
    refresh();
    refreshSizes();
  }, [visit, refresh, refreshSizes]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  function onRemove(line: BagLine): void {
    setRemoving((current) => new Set(current).add(line.id));
    const settle = () =>
      setRemoving((current) => {
        const next = new Set(current);
        next.delete(line.id);
        return next;
      });
    changes.remove(line.id).then(settle, (error: unknown) => {
      settle();
      const offline = (error as Partial<AppError> | null)?.kind === 'network';
      setNotice(t(offline ? 'bag.changeOffline' : 'bag.changeFailed'));
    });
  }

  /** Sends the number wanted of a line, and again while it changed meanwhile; then lets go of it. */
  async function sendQuantity(lineId: string): Promise<void> {
    let sent: number | undefined;
    try {
      while (sent !== wanted.current.get(lineId)) {
        sent = wanted.current.get(lineId);
        if (sent !== undefined) await changes.setQuantity(lineId, sent);
      }
    } catch (error) {
      const offline = (error as Partial<AppError> | null)?.kind === 'network';
      setNotice(t(offline ? 'bag.changeOffline' : 'bag.changeFailed'));
      // Core may have taken a number whose answer was lost: show what it holds.
      refresh();
    }
    wanted.current.delete(lineId);
    setQuantities(new Map(wanted.current));
  }

  function onQuantity(line: BagLine, quantity: number): void {
    const sending = wanted.current.has(line.id);
    wanted.current.set(line.id, quantity);
    setQuantities(new Map(wanted.current));
    if (!sending) void sendQuantity(line.id);
  }

  /** Saved to a closet first; only then out of the bag (a removal Core refuses is put back). */
  function onMove(line: BagLine): void {
    void onMoveToCloset?.(line).then((result) => {
      if (!result.saved) return;
      onRemove(line);
      setNotice(
        result.name ? t('bag.moved', { count: 1, name: result.name }) : t('bag.moved', { count: result.count }),
      );
    });
  }

  /** One size change at a time: every line's chips are disabled until it is over. */
  function onChangeSize(line: BagLine, index: number, lineSizes: LineSizes, variant: BagSizeVariant): void {
    if (sizeChange) return;
    setSizeChange({ line, index, sizes: lineSizes, variant });
    void changeLineSize(line, variant.id).then((result) => {
      setSizeChange(null);
      if (result.ok) return;
      setNotice(result.message);
      // The bag may hold both sizes, and a size that failed may have sold out.
      refresh();
      refreshSizes();
    });
  }

  /** A line's sizes: those it had before its change while one is on its way (Core no longer lists it). */
  function sizesOf(line: BagLine): LineSizes | undefined {
    return sizeChange?.line.id === line.id ? sizeChange.sizes : sizes.get(line.id);
  }

  if (state.kind !== 'ready') {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']} testID="bag-screen">
        <Header title={t('bag.title')} />
        {state.kind === 'failed' ? (
          <View style={styles.message}>
            <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
              {t(state.offline ? 'bag.offline' : 'bag.loadFailed')}
            </Text>
            <Button label={t('bag.tryAgain')} variant="secondary" onPress={state.retry} />
          </View>
        ) : (
          <View style={styles.list} testID="bag-loading">
            <View style={styles.placeholder} />
          </View>
        )}
      </SafeAreaView>
    );
  }

  const lines = shownLines(state.bag.lines, removing, sizeChange).map((line) => {
    const quantity = quantities.get(line.id);
    return quantity === undefined ? line : { ...line, quantity };
  });
  const count = lines.reduce((total, line) => total + line.quantity, 0);
  const soldOut = soldOutLines(lines).length;
  const unfixable = unfixableSoldOutLines(lines, (line) => sizesOf(line)?.variants).length;
  const subtotal = formatPaise(buyableSubtotalPaise(lines));
  const updating = removing.size > 0 || quantities.size > 0 || sizeChange !== null;

  if (lines.length === 0) {
    return (
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']} testID="bag-screen">
        <Header title={t('bag.title')} />
        <View style={styles.empty}>
          <View style={styles.emptyIcon}>
            <Icon name="bag" size={EMPTY_ICON_DP} color="textTertiary" />
          </View>
          <Text variant="title" style={styles.emptyTitle}>
            {t('bag.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.emptyBody}>
            {t('bag.emptyBody')}
          </Text>
          <View style={styles.emptyButton}>
            <Button label={t('bag.startSwiping')} size="compact" onPress={onStartSwiping} />
          </View>
        </View>
        <Notice text={notice} />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']} testID="bag-screen">
      <Header title={t('bag.title')} count={t('bag.count', { count })} />
      <FlatList
        data={lines}
        keyExtractor={(line) => line.id}
        contentContainerStyle={styles.list}
        renderItem={({ item, index }) => {
          const changing = sizeChange?.line.id === item.id;
          const lineSizes = sizesOf(item);
          return (
            <BagItem
              line={item}
              sizes={lineSizes?.variants ?? null}
              heldElsewhere={otherSizesInBag(item, lines)}
              busy={changing || quantities.has(item.id)}
              quantityLocked={changing}
              sizesLocked={sizeChange !== null}
              onChangeSize={(variant) => lineSizes && onChangeSize(item, index, lineSizes, variant)}
              onSizeHeld={(size) => setNotice(t('cart.alreadyInBag', { size }))}
              onRemove={() => onRemove(item)}
              onQuantity={(quantity) => onQuantity(item, quantity)}
              onOpen={() => onOpen(item.id)}
              onSizeGuide={onSizeGuide && lineSizes?.hasSizeChart ? () => onSizeGuide(item.id) : undefined}
              onMove={onMoveToCloset ? () => onMove(item) : undefined}
            />
          );
        }}
      />
      <View style={styles.footer} testID="bag-footer">
        <View style={styles.subtotalRow}>
          <NativeText style={styles.subtotalLabel}>{t('bag.subtotal')}</NativeText>
          <NativeText
            style={[styles.subtotal, updating ? styles.updating : null]}
            accessibilityState={{ busy: updating }}
          >
            {subtotal}
          </NativeText>
        </View>
        {/* Announced when it changes, in place of the sold-out banner the design took away. */}
        <View accessibilityLiveRegion="polite">
          {soldOut > 0 ? (
            <View style={updating ? styles.dimmed : null}>
              <Button
                label={
                  unfixable > 0 ? t('bag.removeSoldOut', { count: unfixable }) : t('bag.pickSize', { count: soldOut })
                }
                variant="blocked"
                size="small"
                labelVariant="buttonSmall"
                onPress={noop}
              />
            </View>
          ) : (
            <Button
              label={t('bag.checkoutTotal', { total: subtotal })}
              size="small"
              disabled={updating}
              onPress={onCheckout}
            />
          )}
        </View>
      </View>
      <Notice text={notice} />
    </SafeAreaView>
  );
}

/**
 * The lines on screen: Core's, less those being removed, with a size change shown at once. While
 * a change is on its way the line stays where it was with its new size, whatever Core holds in
 * between (the new size added at the bottom, then the old line taken out).
 */
function shownLines(
  core: readonly BagLine[],
  removing: ReadonlySet<string>,
  change: SizeChangeInFlight | null,
): BagLine[] {
  if (!change) return core.filter((line) => !removing.has(line.id));
  const own = change.line.id;
  // The size asked for, as a line of its own beside the old one: shown once the change is over.
  const shown = core.filter(
    (line) => !removing.has(line.id) && (line.id === own || line.variant.id !== change.variant.id),
  );
  if (!shown.some((line) => line.id === own)) shown.splice(Math.min(change.index, shown.length), 0, change.line);
  return shown.map((line) => (line.id === own ? { ...line, variant: change.variant } : line));
}

function noop(): void {}

function Header({ title, count }: { title: string; count?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.header}>
      <Text variant="display" accessibilityRole="header">
        {title}
      </Text>
      {count ? (
        <Text variant="bodySmall" color="textTertiary" style={styles.count}>
          {count}
        </Text>
      ) : null}
    </View>
  );
}

function Notice({ text }: { text: string | null }) {
  const styles = useStyles();
  if (!text) return null;
  return (
    <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite" testID="bag-notice">
      <Text variant="caption" color="toastText" style={styles.centered}>
        {text}
      </Text>
    </View>
  );
}

// As in the screens, on #F5F5F7: "My Bag" 30/700 at x20 y26 and the count 14/400 right-aligned to
// x370 at y40; the cards from y68 at x12, 10 apart; the subtotal 16/400 and 16/600 at x20, 2 above
// the 358 x 50 bar, which sits 16 above the tab bar. Dark (dark.md S-28/S-29): the page and the
// footer #0E0B09 (conflict 10), the cards #1A1512, the toast warm grey at 96% with paper text.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surfaceSoft },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingTop: 26,
    paddingHorizontal: 20,
  },
  count: { marginTop: 13 },
  list: { paddingTop: 6, paddingHorizontal: 12, paddingBottom: 10, gap: 10 },
  placeholder: { height: 178, borderRadius: radii.card, backgroundColor: c.card },
  footer: { paddingTop: 8, paddingHorizontal: 16, paddingBottom: 16, gap: 2, backgroundColor: c.surfaceSoft },
  subtotalRow: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 4 },
  subtotalLabel: { color: c.textSecondary, fontFamily: fontFamily.regular, fontSize: 16, lineHeight: 20 },
  subtotal: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 20 },
  updating: { opacity: 0.4 },
  // The blocked bar dims as the checkout button does while it is disabled.
  dimmed: { opacity: 0.6 },
  message: { flex: 1, justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 32 },
  emptyIcon: {
    width: 88,
    height: 88,
    marginBottom: 6,
    borderRadius: radii.pill,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTitle: { fontFamily: fontFamily.bold, fontSize: 24, lineHeight: 28.8, letterSpacing: -0.5, textAlign: 'center' },
  emptyBody: { maxWidth: 280, lineHeight: 19.6, textAlign: 'center' },
  emptyButton: { marginTop: 14 },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 32,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: c.toast,
  },
}));
