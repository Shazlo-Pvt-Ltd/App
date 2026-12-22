import { useApolloClient } from '@apollo/client/react';
import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { logger } from '../../../infrastructure/monitoring/logger';
import { useTranslation } from '../../../lib/i18n';
import { useSessionState } from '../../../session/SessionProvider';
import { bagActionFor, colors, Gradient, photoUrls, Text, type CardProduct } from '../../../ui';
import { restartFeed } from '../api/feedRestart';
import type { FeedGender } from '../api/feed';
import { DeckMessage } from '../components/DeckMessage';
import { DeckSkeleton } from '../components/DeckSkeleton';
import { DiscoverHeader, type Collection } from '../components/DiscoverHeader';
import { OfflineBanner } from '../components/OfflineBanner';
import { SeenAll } from '../components/SeenAll';
import { SwipeDeck } from '../components/SwipeDeck';
import { MOUNTED_CARDS } from '../domain/deck';
import { clearTab, filterRowChips, type FilterTab } from '../domain/filterEditing';
import { NO_FILTERS } from '../domain/filters';
import type { SwipeOutcome } from '../deck/deckController';
import { discoverCollection } from '../filters/discoverCollection';
import { feedFilters } from '../filters/feedFilterStore';
import { useDeck } from '../hooks/useDeck';
import { useFeedFilters } from '../hooks/useFeedFilters';
import { FilterRow } from '../components/FilterRow';

export interface DeckScreenProps {
  onProfile: () => void;
  onJoin: () => void;
  /** The sections on the back of a flipped card (the products feature's, given by the route). */
  renderDetails: (productId: string) => ReactNode;
  /** Adds one of a size to the bag; never rejects, and says what to tell the person. */
  onAddToBag: (variantId: string) => Promise<{ ok: boolean; message: string }>;
  /**
   * Opens Save to closet for the piece (the closets feature's, given by the route) and resolves
   * when it closes: saved or not, and what to tell the person.
   */
  onSaveToCloset: (product: CardProduct) => Promise<{ saved: boolean; message: string | null }>;
  /** Opens Filters for the collection on screen (P5), on a chip's own tab or else the first. */
  onOpenFilters: (gender: FeedGender, tab?: FilterTab) => void;
}

/** The screen's height in the design, to place its background stops (0, 110, 240, 360 and 480 px). */
const DESIGN_HEIGHT = 844;
const NOTICE_MS = 3_000;
const GENDER_OF: Record<Collection, FeedGender> = { woman: 'WOMEN', man: 'MEN' };
const NO_PICKS: Readonly<Record<string, string>> = {};

/**
 * Discover (design screens Discover, DiscoverMen, GuestDiscover, DiscoverOffline,
 * DiscoverOfflineEmpty and SeenAll). Right likes, left passes, up adds the size picked on the card
 * to the bag, down saves it to a closet (P4b). A guest's up- or down-swipe opens the join screen
 * and the card stays.
 */
export function DeckScreen({
  onProfile,
  onJoin,
  renderDetails,
  onAddToBag,
  onSaveToCloset,
  onOpenFilters,
}: DeckScreenProps) {
  const { t } = useTranslation();
  const session = useSessionState();
  const client = useApolloClient();
  const isCustomer = session.status === 'customer';
  // Kept outside the screen: a store opened from the Stores tab may switch it (P5 decision D2).
  const gender = useSyncExternalStore(discoverCollection.subscribe, discoverCollection.get);
  const collection: Collection = gender === 'MEN' ? 'man' : 'woman';
  // Each collection keeps its own filters (P5 decisions D1 and D3).
  const filters = useFeedFilters(gender);
  const query = useMemo(() => ({ gender, filters }), [gender, filters]);
  const deck = useDeck(query);
  // Size picks belong to the account they were made in: another person signed in on this phone
  // starts with none, and a guest who signs up (same uid) keeps theirs.
  const uid = 'uid' in session ? session.uid : null;
  const [picks, setPicks] = useState<{ uid: string | null; sizes: Readonly<Record<string, string>> }>({
    uid,
    sizes: {},
  });
  const pickedSizes = picks.uid === uid ? picks.sizes : NO_PICKS;
  const [notice, setNotice] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // The next cards' photos load before they are needed (section 15).
  useEffect(() => {
    const upcoming = deck.cards.slice(0, MOUNTED_CARDS).flatMap((card, index) => {
      const urls = photoUrls(card.product);
      return index === 0 ? urls : urls.slice(0, 1);
    });
    if (upcoming.length > 0) void Image.prefetch(upcoming).catch(() => false);
  }, [deck.cards]);

  useEffect(() => () => clearTimeout(noticeTimer.current ?? undefined), []);

  function show(key: string): void {
    notify(t(key));
  }

  function notify(message: string): void {
    setNotice(message);
    clearTimeout(noticeTimer.current ?? undefined);
    noticeTimer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  }

  function refused(outcome: SwipeOutcome): void {
    if (outcome === 'full') show('deck.queueFull');
    if (outcome === 'unavailable') show('deck.notReady');
  }

  /** Before an up-swipe flies: everything here is known on the phone, so the card never waits. */
  function canUpSwipe(product: CardProduct, pickedVariantId: string | null): boolean {
    if (!isCustomer) {
      onJoin();
      return false;
    }
    const up = bagActionFor(product, pickedVariantId);
    if (up.kind === 'sold_out') show('deck.soldOut');
    if (up.kind === 'pick_size') show('deck.pickSize');
    return up.kind === 'add' || up.kind === 'external';
  }

  /** Before a down-swipe flies: closets need an account. */
  function canDownSwipe(): boolean {
    if (isCustomer) return true;
    onJoin();
    return false;
  }

  function onSwipe(action: Parameters<typeof deck.swipe>[0]): boolean {
    const top = deck.cards[0];
    if (action === 'SAVE' && top) return saveHeld(top.product);
    const up = action === 'CART' && top ? bagActionFor(top.product, pickedSizes[top.product.id] ?? null) : null;
    if (up?.kind === 'external') {
      // Sold on the label's own site: the swipe counts once its page is opened (section 12).
      void Linking.openURL(up.url).catch(() => undefined);
    }
    if (up?.kind === 'add') return addHeld(up.variantId);
    const outcome = deck.swipe(action);
    refused(outcome);
    return outcome === 'swiped';
  }

  /**
   * The card has left; Core is asked in the background. The CART swipe is queued only once the
   * size is in the bag (section 12); a refused add brings the card back on top with the reason.
   */
  function addHeld(variantId: string): boolean {
    const held = deck.hold('CART');
    if (typeof held === 'string') {
      refused(held);
      return false;
    }
    void onAddToBag(variantId).then((result) => {
      if (result.ok) held.commit();
      else held.restore();
      notify(result.message);
    });
    return true;
  }

  /**
   * The card has left and Save to closet is open. The SAVE swipe is queued only once Core has
   * saved it; closing the sheet unsaved brings the card back on top (decided 2026-12-17).
   */
  function saveHeld(product: CardProduct): boolean {
    const held = deck.hold('SAVE');
    if (typeof held === 'string') {
      refused(held);
      return false;
    }
    void onSaveToCloset(product).then((result) => {
      if (result.saved) held.commit();
      else held.restore();
      if (result.message) notify(result.message);
    });
    return true;
  }

  async function onStartAgain(): Promise<void> {
    setRestarting(true);
    try {
      await restartFeed(client);
      deck.reload();
      // Pieces seen before come back; a size picked on one then is not a pick for this round.
      setPicks({ uid, sizes: {} });
    } catch (error) {
      logger.warn('Feed restart failed', { code: (error as Partial<AppError>).code ?? 'unknown' });
      show('deck.restartFailed');
    } finally {
      setRestarting(false);
    }
  }

  function body() {
    if (deck.cards.length > 0) {
      return (
        <SwipeDeck
          cards={deck.cards}
          pickedSizes={pickedSizes}
          onPickSize={(productId, variantId) =>
            setPicks((current) => {
              const next = { ...(current.uid === uid ? current.sizes : NO_PICKS) };
              if (variantId) next[productId] = variantId;
              else delete next[productId];
              return { uid, sizes: next };
            })
          }
          onSwipe={onSwipe}
          canUpSwipe={canUpSwipe}
          canDownSwipe={canDownSwipe}
          renderDetails={renderDetails}
        />
      );
    }
    switch (deck.status) {
      case 'seen_all':
        return (
          <SeenAll
            onStartAgain={() => void onStartAgain()}
            busy={restarting}
            onChangeFilters={() => onOpenFilters(gender)}
            onClearFilters={filterRowChips(filters).on.length > 0 ? () => feedFilters.set(gender, NO_FILTERS) : null}
          />
        );
      case 'saving':
        return <DeckMessage title={t('deck.savingTitle')} body={t('deck.savingBody')} />;
      case 'error':
        return (
          <DeckMessage
            title={t('deck.errorTitle')}
            body={t('deck.errorBody')}
            action={{ label: t('deck.tryAgain'), onPress: deck.retry }}
          />
        );
      default:
        return <DeckSkeleton />;
    }
  }

  return (
    <Gradient
      colors={['#5F5770', '#9C94AC', '#D8D3E0', '#F4F2F7', colors.background]}
      locations={[0, 110 / DESIGN_HEIGHT, 240 / DESIGN_HEIGHT, 360 / DESIGN_HEIGHT, 480 / DESIGN_HEIGHT]}
      style={styles.root}
    >
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <DiscoverHeader
          isCustomer={isCustomer}
          collection={collection}
          onCollection={(chosen) => discoverCollection.set(GENDER_OF[chosen])}
          onProfile={onProfile}
          onJoin={onJoin}
        />
        <FilterRow
          filters={filters}
          onOpen={(tab) => (tab ? onOpenFilters(gender, tab) : onOpenFilters(gender))}
          onClear={(tab) => feedFilters.set(gender, clearTab(filters, tab))}
        />
        {deck.offline ? <OfflineBanner /> : null}
        <View style={styles.deckArea}>{body()}</View>
        {notice ? (
          <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
            <Text variant="caption" color="textOnBrand" style={styles.noticeText}>
              {notice}
            </Text>
          </View>
        ) : null}
      </SafeAreaView>
    </Gradient>
  );
}

// The deck area as in the screen: padded 0 16 under the filter row.
const styles = StyleSheet.create({
  root: { flex: 1 },
  deckArea: { flex: 1, paddingHorizontal: 16, paddingBottom: 16 },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 32,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 17, 17, 0.86)',
  },
  noticeText: { textAlign: 'center' },
});
