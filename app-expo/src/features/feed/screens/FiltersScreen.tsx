import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text as NativeText, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { ColorFamily } from '../../../infrastructure/graphql/gql/graphql';
import { useTranslation } from '../../../lib/i18n';
import { colors, fontFamily, Text } from '../../../ui';
import type { FeedGender } from '../api/feed';
import { STORE_SEARCH_MAX, useFilterOptions, useFilterStores, type FilterStore } from '../api/filterOptions';
import {
  DISCOUNT_STEPS,
  FILTER_TABS,
  priceTop,
  setPrice,
  tabCount,
  toggleCity,
  toggleIn,
  toggleStore,
  type FilterTab,
} from '../domain/filterEditing';
import { MAX_CITIES, MAX_LABELS, NO_FILTERS, type FeedFilters, type StorePick } from '../domain/filters';
import { PriceRange } from '../components/PriceRange';

export interface FiltersScreenProps {
  gender: FeedGender;
  /** The filters on now; edits stay here until Show results. */
  initial: FeedFilters;
  /** The tab to open on (a chip on Discover opens its own). */
  initialTab?: FilterTab;
  /** Show results: the filters to keep. */
  onApply: (filters: FeedFilters) => void;
  /** Close, ✕ or back: nothing changes. */
  onClose: () => void;
}

const SEARCH_WAIT_MS = 300;
const ICON_DP = 24;

const SWATCH: Record<ColorFamily, string> = {
  BLACK: colors.textPrimary,
  WHITE: colors.background,
  BLUE: colors.swatchBlue,
  BEIGE: colors.swatchBeige,
  GREY: colors.swatchGrey,
  GREEN: colors.swatchGreen,
  PINK: colors.swatchPink,
  MULTICOLOUR: colors.swatchPink,
};
const MULTICOLOUR = [colors.swatchPink, colors.accent, colors.swatchGreen, colors.swatchBlue] as const;
const AVATAR_BACKGROUNDS = [colors.brand, colors.storeSand, colors.storeMist, colors.storeCream] as const;

/** "Marks & Spencer" → "MS": the first letters of the first two words that start with a letter. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter((word) => /^[A-Za-z]/.test(word))
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();
}

/** Core sends materials as it matches them, in lower case ("cotton"); shown "Cotton". */
function materialName(name: string): string {
  return name.charAt(0).toUpperCase() + name.slice(1);
}

function storeOf(store: FilterStore): StorePick | null {
  if (store.kind === 'LOCAL' && store.vendorId) return { kind: 'LOCAL', vendorId: store.vendorId, name: store.name };
  if (store.kind === 'LABEL' && store.brand) return { kind: 'LABEL', brand: store.brand, name: store.name };
  return null;
}

function isPicked(picked: readonly StorePick[], store: StorePick): boolean {
  return picked.some((p) =>
    p.kind === 'LOCAL' && store.kind === 'LOCAL'
      ? p.vendorId === store.vendorId
      : p.kind === 'LABEL' && store.kind === 'LABEL' && p.brand.toLowerCase() === store.brand.toLowerCase(),
  );
}

/**
 * Filters (design screen "Filters"): the seven filter types down the side, each with how many are
 * picked, the picked type's choices beside them, Clear all, Close and Show results. The choices
 * come from Core for the collection; a pick Core no longer offers stays listed, so it can be
 * unpicked. Core's limits (20 big labels, 20 cities) are kept here, with a line saying so.
 */
export function FiltersScreen({ gender, initial, initialTab = 'price', onApply, onClose }: FiltersScreenProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<FeedFilters>(initial);
  const [tab, setTab] = useState<FilterTab>(initialTab);
  const [note, setNote] = useState<string | null>(null);
  const options = useFilterOptions(gender);

  const top = Math.max(
    priceTop(options.kind === 'ready' ? options.value.priceRange?.maxPaise : null),
    draft.maxPricePaise ?? 0,
  );

  function limited(next: FeedFilters | 'limit', message: string): void {
    if (next === 'limit') setNote(message);
    else {
      setNote(null);
      setDraft(next);
    }
  }

  function panel(): ReactNode {
    switch (tab) {
      case 'price':
        return (
          <PriceRange
            minPaise={draft.minPricePaise}
            maxPaise={draft.maxPricePaise}
            topPaise={top}
            onChange={(a, b) => setDraft((current) => setPrice(current, a, b, top))}
          />
        );
      case 'discount':
        return (
          <>
            <Hint text={t('filters.pickOne')} />
            {DISCOUNT_STEPS.map((percent) => {
              const on = draft.minDiscountPercent === percent;
              return (
                <OptionRow
                  key={percent}
                  role="radio"
                  label={t('filters.discount', { percent })}
                  checked={on}
                  onPress={() => setDraft({ ...draft, minDiscountPercent: on ? null : percent })}
                />
              );
            })}
          </>
        );
      case 'stores':
        return (
          <StoresPanel
            gender={gender}
            picked={draft.stores}
            note={note}
            onToggle={(store) => limited(toggleStore(draft, store), t('filters.stores.limit', { max: MAX_LABELS }))}
          />
        );
      default:
        return listPanel();
    }
  }

  function listPanel(): ReactNode {
    if (options.kind !== 'ready') return <Loading state={options} />;
    const offered = options.value;
    let rows: { key: string; label: string; checked: boolean; onPress: () => void; leading?: ReactNode }[];
    switch (tab) {
      case 'product': {
        const shown = [...offered.categories];
        draft.categories.forEach((c) => {
          if (!shown.some((o) => o.slug === c.slug)) shown.unshift({ ...c });
        });
        rows = shown.map((category) => {
          const on = draft.categories.some((c) => c.slug === category.slug);
          return {
            key: category.slug,
            label: category.name,
            checked: on,
            onPress: () =>
              setDraft({
                ...draft,
                categories: on
                  ? draft.categories.filter((c) => c.slug !== category.slug)
                  : [...draft.categories, { slug: category.slug, name: category.name }],
              }),
          };
        });
        break;
      }
      case 'color': {
        const shown = [...draft.colors.filter((c) => !offered.colors.includes(c)), ...offered.colors];
        rows = shown.map((color) => ({
          key: color,
          label: t(`filters.color.${color}`),
          checked: draft.colors.includes(color),
          onPress: () => setDraft({ ...draft, colors: toggleIn(draft.colors, color) }),
          leading: <Swatch color={color} />,
        }));
        break;
      }
      case 'material': {
        const names = offered.materials.map((m) => m.name);
        const shown = [...draft.materials.filter((m) => !names.includes(m)), ...names];
        rows = shown.map((material) => ({
          key: material,
          label: materialName(material),
          checked: draft.materials.includes(material),
          onPress: () => setDraft({ ...draft, materials: toggleIn(draft.materials, material) }),
        }));
        break;
      }
      default: {
        const shown = [...draft.cities.filter((c) => !offered.cities.includes(c)), ...offered.cities];
        rows = shown.map((city) => ({
          key: city,
          label: city,
          checked: draft.cities.includes(city),
          onPress: () => limited(toggleCity(draft, city), t('filters.locationLimit', { max: MAX_CITIES })),
        }));
      }
    }
    if (rows.length === 0) return <Hint text={t('filters.nothing')} />;
    return (
      <>
        <Hint text={t('filters.pickAny')} />
        {note ? <LimitNote text={note} /> : null}
        {rows.map(({ key, ...row }) => (
          <OptionRow key={key} role="checkbox" {...row} />
        ))}
      </>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('filters.close')}
          onPress={onClose}
          style={styles.iconButton}
        >
          <Ionicons name="close" size={ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <NativeText style={styles.title} accessibilityRole="header">
          {t('filters.title')}
        </NativeText>
        <Pressable accessibilityRole="button" onPress={() => setDraft(NO_FILTERS)} style={styles.clearAll}>
          <NativeText style={styles.clearAllText}>{t('filters.clearAll')}</NativeText>
        </Pressable>
      </View>
      <View style={styles.body}>
        <ScrollView style={styles.tabs} accessibilityRole="tablist" accessibilityLabel={t('filters.tabsLabel')}>
          {FILTER_TABS.map((option) => {
            const on = option === tab;
            const count = tabCount(draft, option);
            const name = t(`filters.tab.${option}`);
            return (
              <Pressable
                key={option}
                accessibilityRole="tab"
                accessibilityState={{ selected: on }}
                accessibilityLabel={count > 0 ? t('filters.tabPicked', { tab: name, count }) : name}
                onPress={() => {
                  setTab(option);
                  setNote(null);
                }}
                style={[styles.tab, on ? styles.tabOn : null]}
              >
                <View style={[styles.tabBar, on ? styles.tabBarOn : null]} />
                <NativeText style={[styles.tabText, on ? styles.tabTextOn : null]}>{name}</NativeText>
                {count > 0 ? (
                  <View style={styles.badge}>
                    <NativeText style={styles.badgeText}>{count}</NativeText>
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </ScrollView>
        <ScrollView
          style={styles.panel}
          contentContainerStyle={styles.panelContent}
          keyboardShouldPersistTaps="handled"
        >
          {panel()}
        </ScrollView>
      </View>
      <View style={styles.footer}>
        <Pressable accessibilityRole="button" onPress={onClose} style={[styles.footerButton, styles.closeButton]}>
          <NativeText style={styles.closeText}>{t('filters.closeButton')}</NativeText>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => onApply(draft)}
          style={[styles.footerButton, styles.showButton]}
        >
          <NativeText style={styles.showText}>{t('filters.show')}</NativeText>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function StoresPanel({
  gender,
  picked,
  note,
  onToggle,
}: {
  gender: FeedGender;
  picked: readonly StorePick[];
  note: string | null;
  onToggle: (store: StorePick) => void;
}) {
  const { t } = useTranslation();
  const [typed, setTyped] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed), SEARCH_WAIT_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const stores = useFilterStores(gender, search);
  // The whole list, for "Search 24 stores": the same request as an empty search, from the cache.
  const all = useFilterStores(gender, '');
  const total = all.kind === 'ready' ? all.value.length : null;

  const groups = useMemo(() => {
    if (stores.kind !== 'ready') return null;
    const listed = stores.value.flatMap((store) => {
      const pick = storeOf(store);
      return pick ? [{ pick, city: store.city }] : [];
    });
    // A pick that is no longer listed (and no search is narrowing) stays, so it can be unpicked.
    if (search.trim() === '') {
      picked.forEach((pick) => {
        if (
          !isPicked(
            listed.map((s) => s.pick),
            pick,
          )
        )
          listed.unshift({ pick, city: null });
      });
    }
    return {
      local: listed.filter((store) => store.pick.kind === 'LOCAL'),
      labels: listed.filter((store) => store.pick.kind === 'LABEL'),
    };
  }, [stores, picked, search]);

  const row = ({ pick, city }: { pick: StorePick; city: string | null | undefined }, position: number) => {
    const background = AVATAR_BACKGROUNDS[position % AVATAR_BACKGROUNDS.length] ?? colors.brand;
    return (
      <OptionRow
        key={pick.kind === 'LOCAL' ? `local:${pick.vendorId}` : `label:${pick.brand}`}
        role="checkbox"
        label={pick.name}
        sub={pick.kind === 'LABEL' ? t('filters.stores.labelSub') : (city ?? undefined)}
        checked={isPicked(picked, pick)}
        onPress={() => onToggle(pick)}
        leading={
          <View style={[styles.avatar, { backgroundColor: background }]}>
            <NativeText
              style={[styles.avatarText, { color: background === colors.brand ? colors.accent : colors.brand }]}
            >
              {initials(pick.name)}
            </NativeText>
          </View>
        }
      />
    );
  };

  return (
    <>
      <View style={styles.search}>
        <Ionicons name="search" size={18} color={colors.textTertiary} />
        <TextInput
          accessibilityLabel={t('filters.stores.searchLabel')}
          value={typed}
          onChangeText={setTyped}
          maxLength={STORE_SEARCH_MAX}
          placeholder={total === null ? t('filters.stores.searchLabel') : t('filters.stores.search', { count: total })}
          placeholderTextColor={colors.textTertiary}
          style={styles.searchInput}
        />
      </View>
      {stores.kind !== 'ready' ? (
        <Loading state={stores} />
      ) : !groups ? null : groups.local.length + groups.labels.length === 0 ? (
        <Hint text={search.trim() ? t('filters.stores.noMatch', { search: search.trim() }) : t('filters.nothing')} />
      ) : (
        <>
          <Hint text={t('filters.pickAny')} />
          {note ? <LimitNote text={note} /> : null}
          {groups.local.length > 0 ? <GroupHead text={t('filters.stores.local')} /> : null}
          {groups.local.map((store, position) => row(store, position))}
          {groups.labels.length > 0 ? <GroupHead text={t('filters.stores.labels')} /> : null}
          {groups.labels.map((store, position) => row(store, groups.local.length + position))}
        </>
      )}
    </>
  );
}

function OptionRow({
  role,
  label,
  sub,
  checked,
  onPress,
  leading,
}: {
  role: 'checkbox' | 'radio';
  label: string;
  sub?: string;
  checked: boolean;
  onPress: () => void;
  leading?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={{ checked }}
      accessibilityLabel={sub ? `${label}, ${sub}` : label}
      onPress={onPress}
      style={styles.option}
    >
      <View style={[styles.box, role === 'radio' ? styles.radio : null, checked ? styles.boxOn : null]}>
        {checked ? <Ionicons name="checkmark" size={14} color={colors.textOnBrand} /> : null}
      </View>
      {leading}
      <View style={styles.optionText}>
        <NativeText style={[styles.optionLabel, checked ? styles.optionLabelOn : null]}>{label}</NativeText>
        {sub ? <NativeText style={styles.optionSub}>{sub}</NativeText> : null}
      </View>
    </Pressable>
  );
}

function Swatch({ color }: { color: ColorFamily }) {
  if (color === 'MULTICOLOUR') {
    return <LinearGradient colors={MULTICOLOUR} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.swatch} />;
  }
  return <View style={[styles.swatch, { backgroundColor: SWATCH[color] }]} />;
}

function Hint({ text }: { text: string }) {
  return <NativeText style={styles.hint}>{text}</NativeText>;
}

function LimitNote({ text }: { text: string }) {
  return (
    <NativeText style={styles.limit} accessibilityLiveRegion="polite">
      {text}
    </NativeText>
  );
}

function GroupHead({ text }: { text: string }) {
  return <NativeText style={styles.groupHead}>{text}</NativeText>;
}

function Loading({ state }: { state: { kind: 'loading' } | { kind: 'failed'; offline: boolean; retry: () => void } }) {
  const { t } = useTranslation();
  if (state.kind === 'loading') return <View style={styles.placeholder} testID="filters-loading" />;
  return (
    <View style={styles.failed}>
      <Text variant="body" color="textSecondary">
        {t(state.offline ? 'filters.offline' : 'filters.loadFailed')}
      </Text>
      <Pressable accessibilityRole="button" onPress={state.retry} style={styles.retry}>
        <NativeText style={styles.clearAllText}>{t('filters.tryAgain')}</NativeText>
      </Pressable>
    </View>
  );
}

// As in the screen: a 56 header with a line under it (✕ 48, "Filters" 22/700, Clear all 14/600
// navy); the tabs 132 wide on #F4F4F6, each 58 high with a line, the chosen one white and bold
// with a 4 navy bar, counts in amber 18 circles 11/700; the panel padded 14 16 20; rows 52 high
// with a line, 22 boxes (6 corners, round for one-of), 15 text, bold when picked; group heads
// 11/700 spaced 1; the footer Close (1 part) and Show results (2 parts), 52 high, 12 corners.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 56,
    paddingTop: 4,
    paddingRight: 8,
    paddingLeft: 4,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  iconButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, color: colors.textPrimary, fontFamily: fontFamily.bold, fontSize: 22, letterSpacing: -0.3 },
  clearAll: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  clearAllText: { color: colors.brand, fontFamily: fontFamily.semibold, fontSize: 14 },
  body: { flex: 1, flexDirection: 'row' },
  tabs: { width: 132, flexGrow: 0, backgroundColor: colors.cardBack },
  tab: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    minHeight: 58,
    paddingLeft: 18,
    paddingRight: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.filterTabLine,
  },
  tabOn: { backgroundColor: colors.background },
  tabBar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 4 },
  tabBarOn: { backgroundColor: colors.brand },
  tabText: { color: colors.textSecondary, fontFamily: fontFamily.medium, fontSize: 14 },
  tabTextOn: { color: colors.textPrimary, fontFamily: fontFamily.bold },
  badge: {
    minWidth: 18,
    height: 18,
    paddingHorizontal: 5,
    borderRadius: 999,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { color: colors.brand, fontFamily: fontFamily.bold, fontSize: 11 },
  panel: { flex: 1 },
  panelContent: { paddingTop: 14, paddingHorizontal: 16, paddingBottom: 20 },
  hint: { marginBottom: 6, color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  limit: { marginBottom: 6, color: colors.danger, fontFamily: fontFamily.regular, fontSize: 13 },
  groupHead: {
    paddingTop: 14,
    paddingBottom: 4,
    color: colors.placeholder,
    fontFamily: fontFamily.bold,
    fontSize: 11,
    letterSpacing: 1,
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 52,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: colors.filterRowLine,
  },
  box: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: colors.borderControl,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radio: { borderRadius: 999 },
  boxOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  optionText: { flex: 1, minWidth: 0, gap: 1 },
  optionLabel: { color: colors.textPrimary, fontFamily: fontFamily.medium, fontSize: 15 },
  optionLabelOn: { fontFamily: fontFamily.bold },
  optionSub: { color: colors.placeholder, fontFamily: fontFamily.regular, fontSize: 12 },
  swatch: {
    width: 18,
    height: 18,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(17, 17, 17, 0.15)',
    overflow: 'hidden',
  },
  avatar: { width: 34, height: 34, borderRadius: 999, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: fontFamily.bold, fontSize: 12 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 42,
    paddingHorizontal: 12,
    marginBottom: 8,
    borderRadius: 12,
    backgroundColor: colors.cardBack,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 0,
    color: colors.textPrimary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
  },
  footer: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 28,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  footerButton: { minHeight: 52, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  closeButton: { flex: 1, borderWidth: 1, borderColor: colors.borderButton },
  closeText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  showButton: { flex: 2, backgroundColor: colors.brand },
  showText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 15 },
  placeholder: { height: 200, borderRadius: 12, backgroundColor: colors.surface },
  failed: { gap: 8, paddingTop: 8 },
  retry: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
});
