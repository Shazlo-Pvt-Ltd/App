import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, TextInput, View, type TextInputInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { Button, fontFamily, Icon, makeStyles, radii, Text, useColors, useScheme } from '../../../ui';
import { STORE_SEARCH_MAX, useStores, type StoreCardData, type StoreCollection } from '../api/stores';
import { StoreCardRow } from '../components/StoreCardRow';
import { storeTarget, type StoreTarget } from '../domain/storeLine';

export interface StoresScreenProps {
  /** The collection Discover shows. Stores lists only the stores with pieces in it (decision D6). */
  collection: StoreCollection;
  /** Opens a store's deck (S-39). */
  onOpenStore: (target: StoreTarget) => void;
}

/** Core is asked for a search this long after the last keystroke, so typing a word asks once. */
export const STORE_SEARCH_DEBOUNCE_MS = 300;
const SKELETON_COUNT = 4;
const SEARCH_ICON_DP = 22;
/**
 * The 46 field keeps the 48 touch target. Android widens a touch target only for a view group, never
 * for the input itself, so the slop sits on the view round the input, which focuses it when pressed.
 */
const FIELD_SLOP = { top: 1, bottom: 1 };

interface StoreItem {
  card: StoreCardData;
  target: StoreTarget;
}

/**
 * Stores (S-38): every store with pieces in the collection Discover shows, sorted by name, with a
 * search by name. Tapping a store opens its deck. Guests see it too: Core lists stores to anyone.
 *
 * Not in the design: the loading, empty, no-match and failed states. A card Core sends without the
 * id its kind needs is left out, as it could open nothing.
 */
export function StoresScreen({ collection, onOpenStore }: StoresScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const dark = useScheme() === 'dark';
  const inputRef = useRef<TextInputInstance>(null);
  const [text, setText] = useState('');
  // What Core is asked for: the field's text, trimmed, once typing has paused.
  const [search, setSearch] = useState('');
  useEffect(() => {
    const next = text.trim();
    if (next === search) return;
    const timer = setTimeout(() => setSearch(next), STORE_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text, search]);
  const { state, offline, stores, refresh } = useStores(collection, search);

  const items = useMemo(
    () =>
      stores.flatMap((card): StoreItem[] => {
        const target = storeTarget(card);
        return target ? [{ card, target }] : [];
      }),
    [stores],
  );

  function body() {
    if (state === 'loading') {
      return (
        <View
          accessible
          accessibilityLabel={t('stores.loading')}
          accessibilityState={{ busy: true }}
          style={styles.list}
          testID="stores-loading"
        >
          {Array.from({ length: SKELETON_COUNT }, (_, index) => (
            <View key={index} style={styles.skeleton}>
              <View style={styles.skeletonPhoto} />
              <View style={styles.skeletonPhoto} />
            </View>
          ))}
        </View>
      );
    }
    if (state === 'failed') {
      return (
        <View style={styles.message}>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t(offline ? 'stores.offline' : 'stores.failed')}
          </Text>
          <Button label={t('stores.tryAgain')} variant="secondary" size="medium" hug onPress={refresh} />
        </View>
      );
    }
    if (items.length === 0) {
      return search ? (
        <View style={styles.message}>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('stores.noMatch', { search })}
          </Text>
        </View>
      ) : (
        <View style={styles.message}>
          <Text variant="title" style={styles.centered}>
            {t('stores.emptyTitle')}
          </Text>
          <Text variant="body" color="textSecondary" style={styles.centered}>
            {t('stores.emptyBody')}
          </Text>
        </View>
      );
    }
    return (
      <FlatList
        testID="stores-list"
        data={items}
        keyExtractor={(item) => `${item.target.kind}:${item.target.id}`}
        renderItem={({ item }) => (
          <StoreCardRow
            card={item.card}
            onPress={() => onOpenStore(item.target)}
            testID={`store-${item.target.kind}-${item.target.id}`}
          />
        )}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />
    );
  }

  const listed = state === 'loading' || (state === 'ready' && items.length > 0);
  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text variant="display" accessibilityRole="header" numberOfLines={1}>
          {t('stores.title')}
        </Text>
      </View>
      {/* Only a touch on the icon or in the slop lands here: the input takes its own. Neither a
          screen reader nor a keyboard stops on it, so they reach the input directly. */}
      <Pressable
        accessible={false}
        focusable={false}
        hitSlop={FIELD_SLOP}
        onPress={() => inputRef.current?.focus()}
        style={styles.search}
        testID="stores-search-field"
      >
        <View style={styles.searchIcon}>
          <Icon name="search" size={SEARCH_ICON_DP} color="textTertiary" />
        </View>
        <TextInput
          ref={inputRef}
          value={text}
          // maxLength stops typing at 80; the slice also stops a longer paste on any platform.
          onChangeText={(next) => setText(next.slice(0, STORE_SEARCH_MAX))}
          onSubmitEditing={() => setSearch(text.trim())}
          placeholder={t('stores.search')}
          placeholderTextColor={c.placeholder}
          // Dark only: light keeps the phone's own cursor and handles.
          cursorColor={dark ? c.textPrimary : undefined}
          selectionHandleColor={dark ? c.brand : undefined}
          accessibilityLabel={t('stores.search')}
          returnKeyType="search"
          maxLength={STORE_SEARCH_MAX}
          autoCorrect={false}
          autoCapitalize="none"
          style={styles.searchInput}
          testID="stores-search"
        />
      </Pressable>
      {listed ? (
        <Text variant="label" color="textTertiary" style={styles.caption}>
          {t('stores.caption')}
        </Text>
      ) : null}
      <View style={styles.body}>{body()}</View>
    </SafeAreaView>
  );
}

// As in S-38, on the grey page: 'Stores' at x20 y26 (30/700); the search field 8 below it at x16
// y70, 358 by 46, white with 14 corners and no line, its 22 magnifier 14 in and 12 down, the text
// from 46 in 16/400; the caption 16 below the field at x20 y132 (14/600 grey); the cards from y154,
// 5 below the caption, at x12, 366 wide and 8 apart, with 16 under the last one above the tab bar.
// The messages sit near the top, so the keyboard does not cover them while searching.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.surfaceSoft },
  header: { paddingTop: 26, paddingHorizontal: 20 },
  search: {
    height: 46,
    marginTop: 8,
    marginHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: radii.lg,
    backgroundColor: c.card,
  },
  searchIcon: { marginLeft: 14, marginRight: 10 },
  searchInput: {
    flex: 1,
    alignSelf: 'stretch',
    paddingVertical: 0,
    paddingLeft: 0,
    paddingRight: 14,
    fontFamily: fontFamily.regular,
    fontSize: 16,
    color: c.textPrimary,
  },
  caption: { marginTop: 16, paddingHorizontal: 20 },
  body: { flex: 1 },
  list: { paddingTop: 5, paddingHorizontal: 12, paddingBottom: 16, gap: 8 },
  skeleton: {
    minHeight: 104,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    borderRadius: radii.card,
    backgroundColor: c.skeletonCard,
  },
  skeletonPhoto: { width: 58, height: 80, borderRadius: radii.size, backgroundColor: c.skeletonBlock },
  message: { alignItems: 'center', gap: 12, paddingTop: 40, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
}));
