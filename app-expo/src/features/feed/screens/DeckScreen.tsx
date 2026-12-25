import { useApolloClient } from '@apollo/client/react';
import { Image } from 'expo-image';
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';
import { AppState, Linking, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { logger } from '../../../infrastructure/monitoring/logger';
import { useTranslation } from '../../../lib/i18n';
import { useSessionState } from '../../../session/SessionProvider';
import { bagActionFor, Gradient, makeStyles, photoUrls, radii, Text, useWashes, type CardProduct } from '../../../ui';
import { restartFeed } from '../api/feedRestart';
import { fetchViewerGender } from '../api/viewerGender';
import { DeckMessage } from '../components/DeckMessage';
import { DeckSkeleton } from '../components/DeckSkeleton';
import { DiscoverHeader } from '../components/DiscoverHeader';
import { FilterBar } from '../components/FilterBar';
import { MysteryCoinsSheet } from '../components/MysteryCoinsSheet';
import { OfflineBanner } from '../components/OfflineBanner';
import { SeenAll } from '../components/SeenAll';
import { SwipeDeck } from '../components/SwipeDeck';
import { MOUNTED_CARDS } from '../domain/deck';
import { activeSections, toFeedInput, type FilterSection, type StoreScope } from '../domain/filters';
import type { SwipeOutcome } from '../deck/deckController';
import { useDeck } from '../hooks/useDeck';
import { useFeedFilters } from '../hooks/useFeedFilters';
import { dropPicksNotOffered, usePickCollection } from '../hooks/usePickCollection';

export interface DeckScreenProps {
  onProfile: () => void;
  /** A guest's up- or down-swipe needs an account: the route opens the Join Shazlo sheet. */
  onJoin: () => void;
  /** The build's mysteryCoins flag: the top bar shows the coins pill only while it is on. */
  coinsEnabled: boolean;
  /** The coins on the pill. Core has no balance yet (core-asks P3 #10), so the route passes 0. */
  coinCount: number;
  /** The sections on the back of a flipped card (the products feature's, given by the route). */
  renderDetails: (productId: string) => ReactNode;
  /** Adds one of a size to the bag; never rejects, and says what to tell the person. */
  onAddToBag: (variantId: string) => Promise<{ ok: boolean; message: string }>;
  /**
   * Opens Save to closet for the piece (the closets feature's, given by the route) and resolves
   * when it closes: saved or not, and what to tell the person.
   */
  onSaveToCloset: (product: CardProduct) => Promise<{ saved: boolean; message: string | null }>;
  /**
   * Whether this deck is in front (the route passes its focus; true when left out). Out of focus,
   * the deck fetches nothing, keeps its cards when the shared filters change, and Me.gender is not
   * asked.
   */
  active?: boolean;
  /**
   * A store's deck (S-39): only that store's pieces, with its name in the logo's place and no Brand
   * pill. Without it, Discover.
   */
  store?: StoreScope | null;
  /** Opens Filters (S-16) at a section: the filters row, and Change filters on You have seen it all. */
  onOpenFilters: (section: FilterSection) => void;
  /** A store's deck: WOMEN or MEN was tapped, after the collection changed. The route leaves for Discover. */
  onCollectionPicked?: () => void;
  /** Try again when the session itself could not start: the deck cannot load until it has. */
  onRetrySession: () => void;
}

const NOTICE_MS = 3_000;
const NO_PICKS: Readonly<Record<string, string>> = {};

/**
 * Discover (S-10, S-11, S-14, S-18 and S-19), and a store's deck (S-39). Right likes, left passes, up
 * adds the size picked on the card to the bag, down saves it to a closet (P4b). A guest's up- or
 * down-swipe opens the Join Shazlo sheet and the card stays. A customer starts on the collection of
 * the gender they gave when signing up, unless they have already picked WOMEN or MEN themselves. The
 * collection and filters come from the feed's filters store, shared with Filters and every deck,
 * which remembers each person's collection on this phone so the next launch opens on it before Core
 * is asked anything. WOMEN or MEN in the top bar drops the picks that collection does not offer, as
 * Show in Filters does. A store's deck applies the same filters except brand picks, and asks only
 * for that store (decision D6); its WOMEN and MEN also lead back to Discover (decision D7). Start
 * swiping again restarts the whole feed (decision D8), so every other deck starts over too, once it
 * is in front.
 */
export function DeckScreen({
  onProfile,
  onJoin,
  coinsEnabled,
  coinCount,
  renderDetails,
  onAddToBag,
  onSaveToCloset,
  active = true,
  store = null,
  onOpenFilters,
  onCollectionPicked,
  onRetrySession,
}: DeckScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const w = useWashes();
  const session = useSessionState();
  const client = useApolloClient();
  const isCustomer = session.status === 'customer';
  const customerUid = session.status === 'customer' ? session.uid : null;
  const uid = 'uid' in session ? session.uid : null;
  // Someone else signed in (or the first person since launch) gets their own filters from this very
  // render, so the deck is never asked for another person's first.
  const { uid: filtersUid, filters, settled, store: filtersStore } = useFeedFilters();
  // Blue behind MEN, as the legacy deck was; lilac behind WOMEN and All.
  const wash = filters.gender === 'MEN' ? w.deckMen : w.deck;
  const chooseCollection = usePickCollection(filtersStore);
  // Price, category, fabric and colour apply to every deck; a store's deck asks for that store only.
  const deck = useDeck(toFeedInput(filters, store), { active });
  const inStore = store !== null;
  // The customer whose Me.gender is being asked for, or was answered; cleared when the ask fails.
  const askedUid = useRef<string | null>(null);
  // Raised each time the app comes back to the front: a failed Me.gender read is tried again then.
  const [foregrounds, setForegrounds] = useState(0);
  // Size picks belong to the account they were made in: another person signed in on this phone
  // starts with none, and a guest who signs up (same uid) keeps theirs.
  const [picks, setPicks] = useState<{ uid: string | null; sizes: Readonly<Record<string, string>> }>({
    uid,
    sizes: {},
  });
  const pickedSizes = picks.uid === uid ? picks.sizes : NO_PICKS;
  const [notice, setNotice] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [coinsOpen, setCoinsOpen] = useState(false);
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

  // Me.gender sets the collection of a customer who has none settled yet: asked when someone becomes
  // the customer here (at launch, or after signing in or up). Discover stays mounted under the
  // sign-in modal, so this follows the session, not the mount; while the deck is out of focus (under
  // that modal, or under a store's deck) the ask waits until it is in front again. A failed ask is
  // tried again once the deck finds the network again or the app comes back to the front, unless the
  // person has picked a collection by then. A store's deck leaves the ask to Discover's.
  useEffect(() => {
    if (inStore || !active || !customerUid || filtersUid !== customerUid || settled || deck.offline) return;
    if (askedUid.current === customerUid) return;
    askedUid.current = customerUid;
    void fetchViewerGender(client).then(
      // The store sets it only over nothing settled and only for this person, so neither a pick made
      // meanwhile nor someone who has since left is overridden.
      (gender) => {
        const before = filtersStore.getSnapshot();
        filtersStore.seedGender(customerUid, gender === 'MEN' ? 'MEN' : 'WOMEN');
        // Picks a guest made in WOMEN would leave MEN empty after signing up, as in the top bar.
        dropPicksNotOffered(client, filtersStore, before);
      },
      (error: unknown) => {
        // The collection stays as it is; nothing to tell the person. Asked again later.
        if (askedUid.current === customerUid) askedUid.current = null;
        logger.warn('Viewer gender failed', { code: (error as Partial<AppError>).code ?? 'unknown' });
      },
    );
  }, [inStore, active, client, customerUid, filtersUid, settled, deck.offline, foregrounds, filtersStore]);

  // Back in the front: an empty deck that found no network, or failed, loads again by itself (a deck
  // out of focus waits until it is in front, fetching nothing before).
  const onForeground = useEffectEvent(() => {
    setForegrounds((count) => count + 1);
    if (deck.cards.length === 0 && (deck.status === 'offline' || deck.status === 'error')) deck.retry();
  });
  useEffect(() => {
    let last = AppState.currentState;
    const subscription = AppState.addEventListener('change', (next) => {
      const back = next === 'active' && last !== 'active';
      last = next;
      if (back) onForeground();
    });
    return () => subscription.remove();
  }, []);

  /**
   * WOMEN or MEN in the top bar, dropping the picks that collection does not offer once its options
   * arrive. In a store's deck it also leads back to Discover (S-39's flows).
   */
  function pickCollection(collection: 'WOMEN' | 'MEN'): void {
    chooseCollection(collection);
    if (inStore) onCollectionPicked?.();
  }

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
      // A swipe that reached Core after the restart would hide its piece again.
      await deck.sendSwipes();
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
    // Without a session the swipe queue never opens, and the deck itself would wait on its skeleton for good.
    const sessionFailure = session.status === 'error' ? (session.failure === 'offline' ? 'offline' : 'error') : null;
    const retry = sessionFailure ? onRetrySession : deck.retry;
    switch (sessionFailure ?? deck.status) {
      case 'seen_all':
        return (
          <SeenAll
            onStartAgain={() => void onStartAgain()}
            busy={restarting}
            onChangeFilters={() => onOpenFilters('all')}
          />
        );
      case 'saving':
        return <DeckMessage title={t('deck.savingTitle')} body={t('deck.savingBody')} />;
      case 'offline':
        // Nothing left to swipe and no network: say so, rather than wait on a skeleton.
        return (
          <DeckMessage
            title={t('deck.offlineEmptyTitle')}
            body={t('deck.offlineEmptyBody')}
            action={{ label: t('deck.tryAgain'), onPress: retry }}
          />
        );
      case 'error':
        return (
          <DeckMessage
            title={t('deck.errorTitle')}
            body={t('deck.errorBody')}
            action={{ label: t('deck.tryAgain'), onPress: retry }}
          />
        );
      default:
        return <DeckSkeleton />;
    }
  }

  // You have seen it all is centred between the filters row and the tab bar, so it skips the card's padding.
  const seenAll = deck.cards.length === 0 && deck.status === 'seen_all';
  // "Keep swiping" holds only while there are cards to swipe; an empty deck says it is offline itself.
  const offlineBanner = deck.offline && deck.cards.length > 0;
  // A store's deck ignores brand picks, so its row does not show them as on.
  const picked = activeSections(filters);
  const shownActive = inStore ? new Set([...picked].filter((section) => section !== 'brand')) : picked;

  return (
    <Gradient colors={wash.colors} locations={wash.locations} style={styles.root}>
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
        <DiscoverHeader
          collection={filters.gender}
          onCollection={pickCollection}
          onProfile={onProfile}
          coinsEnabled={coinsEnabled}
          coinCount={coinCount}
          onCoins={coinsEnabled ? () => setCoinsOpen(true) : undefined}
          title={store?.name || undefined}
        />
        <FilterBar active={shownActive} anyActive={shownActive.size > 0} hideBrand={inStore} onOpen={onOpenFilters} />
        {offlineBanner ? <OfflineBanner /> : null}
        <View style={seenAll ? styles.root : [styles.deckArea, offlineBanner ? styles.deckAreaOffline : null]}>
          {body()}
        </View>
        {notice ? (
          <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite" testID="deck-notice">
            <Text variant="caption" color="toastText" style={styles.noticeText}>
              {notice}
            </Text>
          </View>
        ) : null}
      </SafeAreaView>
      {coinsEnabled ? <MysteryCoinsSheet visible={coinsOpen} onClose={() => setCoinsOpen(false)} /> : null}
    </Gradient>
  );
}

// From the top: the top bar (54), the filters row 10 under it (32), then the deck area, padded 16,
// with the card 12 under the row, or the offline banner 12 under the row and the card 13 under the
// banner (S-19). You have seen it all is centred in what is left above the tab bar. In dark the wash is
// flat ink (S-10, S-39).
const useStyles = makeStyles((c) => ({
  root: { flex: 1 },
  deckArea: { flex: 1, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 16 },
  deckAreaOffline: { paddingTop: 13 },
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
  noticeText: { textAlign: 'center' },
}));
