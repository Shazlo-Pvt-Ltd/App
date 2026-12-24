import { useFocusEffect, useIsFocused, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo } from 'react';
import { BackHandler } from 'react-native';

import { useJoinSheet } from '../../application/JoinSheet';
import { useAddToBag } from '../../features/cart';
import { useSaveToCloset } from '../../features/closets';
import { DeckScreen, type StoreScope } from '../../features/feed';
import { ProductDetailsBody } from '../../features/products';
import { env } from '../../lib/env';
import { useRetrySession } from '../../session/SessionProvider';

/** A local store is named by its vendor's UUID. */
const VENDOR_ID = /^[0-9a-f-]{36}$/i;
/** Core's longest brand (MAX_BRAND). */
const MAX_BRAND_LENGTH = 120;

/** The store the link names, or null when it names none Core could have. */
function storeFrom(kind: unknown, id: unknown, name: unknown): StoreScope | null {
  if (typeof id !== 'string') return null;
  const shown = typeof name === 'string' ? name : '';
  if (kind === 'LOCAL') return VENDOR_ID.test(id) ? { kind: 'LOCAL', vendorId: id, name: shown } : null;
  if (kind === 'LABEL') {
    const brand = id.trim();
    if (brand.length === 0 || brand.length > MAX_BRAND_LENGTH) return null;
    return { kind: 'LABEL', brand, name: shown || brand };
  }
  return null;
}

/**
 * A store's deck (S-39), opened from Stores. It is a hidden tab, so the tab bar stays under it with
 * Discover shown as the tab in use (the tabs layout). It is Discover's deck for one store: the shared
 * collection and filters, without brand picks (decision D6), and the store's name for the logo. As
 * drawn, it has no back or close control (decision D7): WOMEN or MEN goes to Discover, the tab bar
 * leaves as usual, and Android's Back returns to Stores. A link that names no store goes to Stores.
 */
export default function StoreDeckRoute() {
  const router = useRouter();
  const { kind, id, name } = useLocalSearchParams<{ kind?: string; id?: string; name?: string }>();
  const store = useMemo(() => storeFrom(kind, id, name), [kind, id, name]);
  const focused = useIsFocused();
  const addToBag = useAddToBag();
  const saveToCloset = useSaveToCloset();
  const joinSheet = useJoinSheet();
  const retrySession = useRetrySession();

  useEffect(() => {
    // Navigating, not redirecting, so no second screen is stacked over the tabs.
    if (!store) router.navigate('/stores');
  }, [store, router]);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        router.navigate('/stores');
        return true;
      });
      return () => subscription.remove();
    }, [router]),
  );

  if (!store) return null;
  return (
    <>
      <DeckScreen
        // Another store gets a deck of its own, so the last store's cards never show under its name.
        key={store.kind === 'LOCAL' ? `LOCAL:${store.vendorId}` : `LABEL:${store.brand}`}
        store={store}
        onProfile={() => router.push('/profile')}
        onJoin={joinSheet.open}
        coinsEnabled={env().features.mysteryCoins}
        coinCount={0}
        renderDetails={(productId) => <ProductDetailsBody productId={productId} />}
        onAddToBag={addToBag}
        onSaveToCloset={saveToCloset.ask}
        active={focused}
        // Filters opened here leaves Brand out: the deck is one store already.
        onOpenFilters={(section) => router.push({ pathname: '/filters', params: { section, scope: 'store' } })}
        onCollectionPicked={() => router.navigate('/')}
        onRetrySession={retrySession}
      />
      {saveToCloset.sheet}
    </>
  );
}
