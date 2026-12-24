import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Linking } from 'react-native';

import { useJoinSheet } from '../../application/JoinSheet';
import { useAddToBag, useBagVariantIds } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { useLikeProgress } from '../../features/feed';
import { LikedScreen } from '../../features/liked';
import { useTranslation } from '../../lib/i18n';
import { useRetrySession, useSessionState } from '../../session/SessionProvider';
import { bagActionFor, SizesSheet, type CardProduct } from '../../ui';

/** A tile's Add to bag waiting on Pick sizes: the piece, and how to answer the tile once it closes. */
interface Sizing {
  product: CardProduct;
  done: (message: string | null) => void;
}

/**
 * Liked. The list is asked for again each time the tab comes into view (architecture section 8).
 * Likes still in the swipe queue show as "Saving…"; a like Core did not keep while the tab is in
 * view is mentioned once.
 *
 * Each tile offers Add to closet and Add to bag (S-20). For a guest both open the Join sheet. Add to
 * bag puts one of the piece in the bag and opens it; a piece with several sizes gets Pick sizes
 * first, where a size already in the bag cannot be picked (one line per size).
 */
export default function LikedRoute() {
  const router = useRouter();
  const { t } = useTranslation();
  const { open: openJoinSheet } = useJoinSheet();
  const isCustomer = useSessionState().status === 'customer';
  const retrySession = useRetrySession();
  const addToBag = useAddToBag();
  const inBag = useBagVariantIds();
  const { ask: askCloset, sheet: closetSheet } = useSaveToCloset();
  const [sizing, setSizing] = useState<Sizing | null>(null);
  const [visit, setVisit] = useState(0);
  const [inViewSince, setInViewSince] = useState(() => Date.now());
  const progress = useLikeProgress(inViewSince);
  useFocusEffect(
    useCallback(() => {
      setVisit((count) => count + 1);
      setInViewSince(Date.now());
    }, []),
  );

  /** Adds one of the size and opens the bag; otherwise says why it was not added. */
  const add = useCallback(
    async (variantId: string): Promise<string | null> => {
      const result = await addToBag(variantId);
      if (!result.ok) return result.message;
      router.navigate('/cart');
      return null;
    },
    [addToBag, router],
  );

  const onAddToCloset = useCallback(
    async (product: CardProduct): Promise<string | null> => {
      if (!isCustomer) {
        openJoinSheet();
        return null;
      }
      return (await askCloset(product)).message;
    },
    [isCustomer, openJoinSheet, askCloset],
  );

  const onAddToBag = useCallback(
    async (product: CardProduct): Promise<string | null> => {
      const action = bagActionFor(product, null);
      // Sold on the label's own site: nothing here needs an account, as on the piece's card.
      if (action.kind === 'external') {
        await Linking.openURL(action.url).catch(() => undefined);
        return null;
      }
      if (!isCustomer) {
        openJoinSheet();
        return null;
      }
      switch (action.kind) {
        case 'sold_out':
          return t('liked.soldOut');
        case 'add':
          return add(action.variantId);
        case 'pick_size':
          return new Promise<string | null>((done) => setSizing({ product, done }));
      }
    },
    [isCustomer, openJoinSheet, t, add],
  );

  function closeSizes(): void {
    sizing?.done(null);
    setSizing(null);
  }

  function addPicked([variantId]: string[]): void {
    const waiting = sizing;
    setSizing(null);
    if (!waiting) return;
    if (variantId) void add(variantId).then(waiting.done);
    else waiting.done(null);
  }

  return (
    <>
      <LikedScreen
        visit={visit}
        saving={progress.saving}
        notKept={progress.notKept}
        onStartSwiping={() => router.navigate('/')}
        onOpen={(id) => router.push({ pathname: '/liked/[id]', params: { id } })}
        onAddToCloset={onAddToCloset}
        onAddToBag={onAddToBag}
        onRetrySession={retrySession}
      />
      <SizesSheet
        pieces={sizing ? [sizing.product] : null}
        total={1}
        onCancel={closeSizes}
        onAdd={addPicked}
        totalPaise={([variantId]) =>
          sizing?.product.variants.find((variant) => variant.id === variantId)?.pricePaise ?? null
        }
        disabledVariantIds={inBag}
      />
      {closetSheet}
    </>
  );
}
