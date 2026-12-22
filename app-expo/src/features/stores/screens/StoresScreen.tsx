import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text as NativeText, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import { initials } from '../../../lib/initials';
import { Button, colors, fontFamily, Text } from '../../../ui';
import { STORE_SEARCH_MAX, useStores, type StoreListItem } from '../api/stores';

export interface StoresScreenProps {
  /** A store was tapped: Discover with that store alone (P5 decision D2, the route's). */
  onOpen: (store: StoreListItem) => void;
}

const SEARCH_WAIT_MS = 300;
const PHOTOS = 2;
const LOADING_CARDS = 3;

/** The design's initials circles, in turn: black, navy, sand, cream. */
const AVATARS = [
  { background: colors.textPrimary, text: colors.textOnBrand },
  { background: colors.brand, text: colors.accent },
  { background: colors.storeSand, text: colors.brand },
  { background: colors.storeCream, text: colors.brand },
] as const;

function storeKey(store: StoreListItem): string {
  return store.kind === 'LOCAL' ? `local:${store.vendorId ?? store.name}` : `label:${store.brand ?? store.name}`;
}

/**
 * Stores (design screen "Stores"): every local store and big label with something to swipe, by
 * name, searched on Core. Tapping one swipes that store alone in Discover.
 */
export function StoresScreen({ onOpen }: StoresScreenProps) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const state = useStores(search);

  function body() {
    switch (state.kind) {
      case 'loading':
        return (
          <View style={styles.list} testID="stores-loading">
            {Array.from({ length: LOADING_CARDS }, (_, cell) => (
              <View key={cell} style={styles.placeholder} />
            ))}
          </View>
        );
      case 'failed':
        return (
          <View style={styles.message}>
            <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
              {t(state.offline ? 'stores.offline' : 'stores.loadFailed')}
            </Text>
            <Button label={t('stores.tryAgain')} variant="secondary" onPress={state.retry} />
          </View>
        );
      case 'ready':
        if (state.stores.length === 0) {
          return (
            <View style={styles.message}>
              <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
                {search.trim() === '' ? t('stores.empty') : t('stores.noMatch', { search: search.trim() })}
              </Text>
            </View>
          );
        }
        return (
          <FlatList
            data={state.stores}
            keyExtractor={storeKey}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            renderItem={({ item, index }) => <StoreRow store={item} position={index} onPress={() => onOpen(item)} />}
          />
        );
    }
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <Text variant="display" accessibilityRole="header">
          {t('stores.title')}
        </Text>
      </View>
      <View style={styles.searchWrap}>
        <View style={styles.search}>
          <Ionicons name="search-outline" size={20} color={colors.textTertiary} />
          <TextInput
            accessibilityLabel={t('stores.search')}
            placeholder={t('stores.search')}
            placeholderTextColor={colors.placeholder}
            value={typed}
            onChangeText={setTyped}
            maxLength={STORE_SEARCH_MAX}
            returnKeyType="search"
            autoCorrect={false}
            style={styles.searchInput}
          />
        </View>
      </View>
      <NativeText style={styles.lead}>{t('stores.swipeOne')}</NativeText>
      {body()}
    </SafeAreaView>
  );
}

function StoreRow({ store, position, onPress }: { store: StoreListItem; position: number; onPress: () => void }) {
  const { t } = useTranslation();
  const women = store.genders.includes('WOMEN');
  const men = store.genders.includes('MEN');
  const shown = women && men ? t('stores.womenMen') : women ? t('stores.women') : men ? t('stores.men') : '';
  const spoken = women && men ? t('stores.womenAndMen') : shown;
  const avatar = AVATARS[position % AVATARS.length] ?? AVATARS[0];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken ? t('stores.card', { name: store.name, collections: spoken }) : store.name}
      accessibilityHint={t('stores.cardHint')}
      onPress={onPress}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.photos}>
        {Array.from({ length: PHOTOS }, (_, slot) => {
          const url = store.previewImages[slot];
          return url ? (
            <Image key={slot} testID="store-photo" source={{ uri: url }} contentFit="cover" style={styles.photo} />
          ) : (
            <View key={slot} style={[styles.photo, styles.photoEmpty]} />
          );
        })}
      </View>
      <View style={styles.info}>
        <View style={styles.nameRow}>
          {store.logoUrl ? (
            <Image testID="store-logo" source={{ uri: store.logoUrl }} contentFit="cover" style={styles.avatar} />
          ) : (
            <View style={[styles.avatar, { backgroundColor: avatar.background }]}>
              <NativeText style={[styles.initials, { color: avatar.text }]}>{initials(store.name)}</NativeText>
            </View>
          )}
          <NativeText style={styles.name} numberOfLines={1}>
            {store.name}
          </NativeText>
        </View>
        {shown ? <NativeText style={styles.collections}>{shown}</NativeText> : null}
      </View>
      <View style={styles.chevron}>
        <Ionicons name="chevron-forward" size={20} color={colors.textTertiary} />
      </View>
    </Pressable>
  );
}

// As in the screen: a #F5F5F7 page; the title padded 22 20 8; the search padded 4 16 12, a white
// 46-high box with 14 corners; the lead line 13/600 grey, padded 4 20 8. The list padded 0 12 12,
// 10 between cards: white, 18 corners, padded 12 8 12 12, 14 between parts; two 58 by 78 photos
// 4 apart with 10 corners; a 36 circle (logo or 13/800 initials), the name 17/700 in capitals,
// the collections 13 grey under the name; a 40-wide chevron.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.surfaceSoft },
  header: { paddingTop: 22, paddingHorizontal: 20, paddingBottom: 8 },
  searchWrap: { paddingTop: 4, paddingHorizontal: 16, paddingBottom: 12 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 14,
    backgroundColor: colors.background,
  },
  searchInput: { flex: 1, minWidth: 0, fontFamily: fontFamily.regular, fontSize: 16, color: colors.textPrimary },
  lead: {
    paddingTop: 4,
    paddingHorizontal: 20,
    paddingBottom: 8,
    fontFamily: fontFamily.semibold,
    fontSize: 13,
    letterSpacing: 0.4,
    color: colors.textTertiary,
  },
  list: { paddingHorizontal: 12, paddingBottom: 12, gap: 10 },
  placeholder: { height: 102, borderRadius: 18, backgroundColor: colors.cardPlaceholder },
  message: { flex: 1, justifyContent: 'center', gap: 16, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingTop: 12,
    paddingRight: 8,
    paddingBottom: 12,
    paddingLeft: 12,
    borderRadius: 18,
    backgroundColor: colors.background,
  },
  pressed: { opacity: 0.85 },
  photos: { flexDirection: 'row', gap: 4 },
  photo: { width: 58, height: 78, borderRadius: 10 },
  photoEmpty: { backgroundColor: colors.cardPlaceholder },
  info: { flex: 1, minWidth: 0, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(17, 17, 17, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  initials: { fontFamily: fontFamily.extrabold, fontSize: 13, letterSpacing: 0.5 },
  name: {
    flexShrink: 1,
    fontFamily: fontFamily.bold,
    fontSize: 17,
    letterSpacing: 0.2,
    textTransform: 'uppercase',
    color: colors.textPrimary,
  },
  collections: { paddingLeft: 46, fontFamily: fontFamily.regular, fontSize: 13, color: colors.textTertiary },
  chevron: { width: 40, alignItems: 'center' },
});
