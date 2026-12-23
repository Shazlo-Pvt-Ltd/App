import { Image } from 'expo-image';
import { useRef, useState } from 'react';
import { Pressable, TextInput, View, type TextInputInstance } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { Avatar, CheckboxMark, fontFamily, Icon, makeStyles, radii, Text, useColors, useScheme } from '../../../ui';
import { matchShops, type BrandOption } from '../domain/filterForm';

export interface ShopListProps {
  /** Every shop on offer, local shops and big labels together. */
  shops: readonly BrandOption[];
  picked: (shop: BrandOption) => boolean;
  onToggle: (shop: BrandOption) => void;
}

const SEARCH_DP = 44;
/** The 44 field keeps the 48 touch target: the slop sits on the view round the input, as on Stores. */
const SEARCH_SLOP = { top: 2, bottom: 2 };
const SEARCH_ICON_DP = 18;
const PHOTO_DP = 36;
const ROW_DP = 56;
/** Names and searches are short; this also stops a long paste. */
const SEARCH_MAX = 80;

/**
 * The Shops pane of the Filters sheet (options book A-SW-12 · 3): a search field that narrows the
 * list on the phone as it is typed (Core is not asked), the local shops as rows with a checkbox, a
 * round photo, the name and its city under it, then BIG LABELS and the big labels, each with "Big
 * label" under its name. Each row is one checkbox for screen readers, with the whole row as its 48+
 * touch target.
 */
export function ShopList({ shops, picked, onToggle }: ShopListProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const dark = useScheme() === 'dark';
  const inputRef = useRef<TextInputInstance>(null);
  const [search, setSearch] = useState('');
  const { local, labels } = matchShops(shops, search);
  const placeholder = t('filters.searchShops', { count: shops.length });

  function row(shop: BrandOption, under: string | null) {
    const on = picked(shop);
    return (
      <Pressable
        key={`${shop.kind}:${shop.id}`}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: on }}
        accessibilityLabel={under ? `${shop.name}, ${under}` : shop.name}
        onPress={() => onToggle(shop)}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        testID={`filters-shop-${shop.kind}:${shop.id}`}
      >
        <CheckboxMark checked={on} />
        {shop.photoUrl ? (
          <Image
            source={{ uri: shop.photoUrl }}
            contentFit="cover"
            style={styles.photo}
            accessibilityIgnoresInvertColors
            testID={`filters-shop-${shop.kind}:${shop.id}-photo`}
          />
        ) : (
          <Avatar name={shop.name} size={PHOTO_DP} />
        )}
        <View style={styles.text}>
          <Text variant="body" numberOfLines={1}>
            {shop.name}
          </Text>
          {under ? (
            <Text variant="caption" color="textTertiary" numberOfLines={1}>
              {under}
            </Text>
          ) : null}
        </View>
      </Pressable>
    );
  }

  return (
    <View testID="filters-shops">
      {/* Only a touch on the icon or in the slop lands here: the input takes its own. */}
      <Pressable
        accessible={false}
        focusable={false}
        hitSlop={SEARCH_SLOP}
        onPress={() => inputRef.current?.focus()}
        style={styles.search}
        testID="filters-shop-search-field"
      >
        <Icon name="search" size={SEARCH_ICON_DP} color="textTertiary" />
        <TextInput
          ref={inputRef}
          value={search}
          onChangeText={(next) => setSearch(next.slice(0, SEARCH_MAX))}
          placeholder={placeholder}
          placeholderTextColor={c.placeholder}
          // Dark only: light keeps the phone's own cursor and handles.
          cursorColor={dark ? c.textPrimary : undefined}
          selectionHandleColor={dark ? c.brand : undefined}
          accessibilityLabel={placeholder}
          returnKeyType="search"
          maxLength={SEARCH_MAX}
          autoCorrect={false}
          autoCapitalize="none"
          style={styles.input}
          testID="filters-shop-search"
        />
      </Pressable>
      {local.map((shop) => row(shop, shop.city))}
      {labels.length > 0 ? (
        <Text variant="sectionLabel" color="textTertiary" style={styles.caption} testID="filters-big-labels">
          {t('filters.bigLabels').toLocaleUpperCase('en-IN')}
        </Text>
      ) : null}
      {labels.map((shop) => row(shop, t('filters.bigLabel')))}
      {local.length === 0 && labels.length === 0 ? (
        <Text variant="bodySmall" color="textSecondary" accessibilityLiveRegion="polite" style={styles.none}>
          {t('filters.noShops', { search: search.trim() })}
        </Text>
      ) : null}
    </View>
  );
}

// As in A-SW-12 · 3: the field 44 high with 10 corners and a 1 grey border, the 18 magnifier 12 in,
// 15/400 text; rows 56 high with a hairline under each, the 22 box, a 36 round photo 12 after it and
// the name 15/400 with its city 13/400 grey under it; BIG LABELS 13/600 grey, spaced out, 14 above
// its rows. In dark: the field #1A1512 with a #4A3F37 border, hairlines #2E2622.
const useStyles = makeStyles((c) => ({
  search: {
    height: SEARCH_DP,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    borderWidth: 1,
    borderColor: c.borderControl,
    borderRadius: radii.field,
    backgroundColor: c.card,
    marginBottom: 4,
  },
  input: {
    flex: 1,
    alignSelf: 'stretch',
    paddingVertical: 0,
    paddingLeft: 0,
    paddingRight: 12,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    color: c.textPrimary,
  },
  row: {
    minHeight: ROW_DP,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  pressed: { opacity: 0.6 },
  photo: { width: PHOTO_DP, height: PHOTO_DP, borderRadius: PHOTO_DP / 2, backgroundColor: c.cardPlaceholder },
  text: { flex: 1, gap: 2 },
  caption: { marginTop: 14, letterSpacing: 1 },
  none: { marginTop: 16 },
}));
