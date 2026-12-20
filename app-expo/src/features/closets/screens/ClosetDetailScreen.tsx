import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text as NativeText, useWindowDimensions, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { brandLine, Button, colors, fontFamily, photoUrls, priceLine, Text } from '../../../ui';
import { useCloset, useClosetChanges, type ClosetDetail, type ClosetPiece } from '../api/closet';
import { SizesSheet } from '../components/SizesSheet';
import { initial } from '../domain/closetCard';
import { addable, canEdit, myRole, peopleLine, splitForBag } from '../domain/closetDetail';

export interface ClosetDetailScreenProps {
  closetId: string;
  onBack: () => void;
  onOpenPiece: (productId: string) => void;
  onShare: () => void;
  /** Left (or deleted, as the last one in it): back to My Closets. */
  onLeft: () => void;
  /** Adds one of this size to the bag (the cart feature's, given by the route). */
  addVariant: (variantId: string) => Promise<{ ok: boolean; message: string }>;
}

const PAD = 16;
const GAP = 12;
const ICON_DP = 24;
const REMOVE_DP = 18;
const TICK_DP = 16;
const AVATARS_SHOWN = 3;
const NOTICE_MS = 3_000;

type Product = ClosetPiece['product'];

/**
 * Closet detail (design screen "ClosetDetail"): who is in it with Invite, how many pieces and how
 * many chosen, the pieces with who added each, remove, and Add to bag for the chosen ones (sizes
 * asked first where a piece has several). More options: Leave closet.
 *
 * Viewers see no remove and no Invite; they can still add pieces to their own bag. Not in the
 * design: the loading, empty, gone and failed states, the sizes sheet, and Leave closet.
 */
export function ClosetDetailScreen({
  closetId,
  onBack,
  onOpenPiece,
  onShare,
  onLeft,
  addVariant,
}: ClosetDetailScreenProps) {
  const { t } = useTranslation();
  const { state } = useCloset(closetId);
  const changes = useClosetChanges();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [askSizes, setAskSizes] = useState<Product[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const { width } = useWindowDimensions();
  const cardWidth = Math.floor((width - PAD * 2 - GAP) / 2);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  const closet = state.kind === 'ready' ? state.closet : null;
  const meId = state.kind === 'ready' ? state.meId : '';
  const role = closet ? myRole(closet.members, meId) : null;
  const editor = canEdit(role);
  const pieces = closet ? closet.entries.filter((entry) => !removing.has(entry.product.id)) : [];
  const chosenPieces = pieces.map((entry) => entry.product).filter((product) => chosen.has(product.id));
  const total = chosenPieces.reduce((sum, product) => sum + priceLine(product, null).pricePaise, 0);

  function toggle(productId: string): void {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  }

  function remove(productId: string): void {
    setRemoving((current) => new Set(current).add(productId));
    setChosen((current) => {
      const next = new Set(current);
      next.delete(productId);
      return next;
    });
    changes.remove(closetId, productId).then(
      () => undefined,
      (error: AppError) => {
        setRemoving((current) => {
          const next = new Set(current);
          next.delete(productId);
          return next;
        });
        setNotice(
          t(
            error.kind === 'network'
              ? 'closetDetail.removeOffline'
              : error.code === 'closet_read_only'
                ? 'closetDetail.readOnly'
                : 'closetDetail.removeFailed',
          ),
        );
      },
    );
  }

  /** Puts the chosen pieces in the bag: one-size ones through the closet, the rest by the size picked. */
  async function addChosen(variantIds: string[]): Promise<void> {
    setAskSizes(null);
    setAdding(true);
    const { asIs } = splitForBag(chosenPieces);
    let added = 0;
    const failures: string[] = [];
    if (asIs.length > 0) {
      try {
        await changes.addToBag(
          closetId,
          asIs.map((product) => product.id),
        );
        added += asIs.length;
      } catch (raw) {
        const error = raw as AppError;
        failures.push(t(error.kind === 'network' ? 'closetDetail.addOffline' : 'closetDetail.addFailed'));
      }
    }
    for (const variantId of variantIds) {
      const result = await addVariant(variantId);
      if (result.ok) added += 1;
      else failures.push(result.message);
    }
    setAdding(false);
    if (added > 0) setChosen(new Set());
    if (failures.length === 0) setNotice(t('closetDetail.added', { count: added }));
    else if (added > 0) {
      setNotice(t('closetDetail.addPartly', { added, failed: failures.length, reason: failures[0] }));
    } else setNotice(failures[0] ?? t('closetDetail.addFailed'));
  }

  function startAdding(): void {
    const { needSize } = splitForBag(chosenPieces);
    if (needSize.length > 0) setAskSizes(needSize);
    else void addChosen([]);
  }

  function leave(current: ClosetDetail): void {
    const last = current.members.length <= 1;
    Alert.alert(
      t(last ? 'closetDetail.leaveLastTitle' : 'closetDetail.leaveTitle'),
      t(last ? 'closetDetail.leaveLastBody' : 'closetDetail.leaveBody'),
      [
        { text: t('closetDetail.cancel'), style: 'cancel' },
        {
          text: t('closetDetail.leave'),
          style: 'destructive',
          onPress: () =>
            void changes
              .leave(closetId)
              .then(onLeft, (error: AppError) =>
                setNotice(t(error.kind === 'network' ? 'closetDetail.leaveOffline' : 'closetDetail.leaveFailed')),
              ),
        },
      ],
    );
  }

  function moreOptions(current: ClosetDetail): void {
    Alert.alert(current.name, undefined, [
      { text: t('closetDetail.leave'), style: 'destructive', onPress: () => leave(current) },
      { text: t('closetDetail.cancel'), style: 'cancel' },
    ]);
  }

  function body() {
    if (state.kind === 'loading') return <View style={styles.placeholder} testID="closet-loading" />;
    if (state.kind === 'gone') return <Message text={t('closetDetail.gone')} />;
    if (state.kind === 'failed') {
      return (
        <Message text={t(state.offline ? 'closetDetail.offline' : 'closetDetail.loadFailed')}>
          <Button label={t('closetDetail.tryAgain')} variant="secondary" onPress={state.retry} />
        </Message>
      );
    }
    const current = state.closet;
    const people = peopleLine(current.members, meId);
    const peopleText = t(`closetDetail.people.${people.key}`, {
      a: people.names[0],
      b: people.names[1],
      count: people.others,
    });
    const header = (
      <View style={styles.listHead}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetDetail.membersLabel', { people: peopleText })}
          onPress={onShare}
          style={styles.members}
        >
          <View style={styles.avatars}>
            {current.members.slice(0, AVATARS_SHOWN).map((member, index) => (
              <View
                key={member.id}
                style={[
                  styles.avatar,
                  index === 0 ? styles.avatarFirst : null,
                  index > 0 ? styles.avatarOverlap : null,
                ]}
              >
                <NativeText style={styles.avatarText}>{initial(member.firstName)}</NativeText>
              </View>
            ))}
          </View>
          <NativeText style={styles.peopleText} numberOfLines={1}>
            {peopleText}
          </NativeText>
          {editor ? (
            <View style={styles.invite}>
              <Ionicons name="add" size={16} color={colors.textPrimary} />
              <NativeText style={styles.inviteText}>{t('closetDetail.invite')}</NativeText>
            </View>
          ) : null}
        </Pressable>
        {editor ? null : <NativeText style={styles.viewerNote}>{t('closetDetail.viewerNote')}</NativeText>}
        {pieces.length > 0 ? (
          <View style={styles.countRow}>
            <NativeText style={styles.countText}>
              {chosen.size > 0
                ? t('closetDetail.countSelected', { count: pieces.length, selected: chosen.size })
                : t('closetDetail.count', { count: pieces.length })}
            </NativeText>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                setChosen(
                  chosen.size > 0
                    ? new Set()
                    : new Set(pieces.filter((entry) => addable(entry.product)).map((entry) => entry.product.id)),
                )
              }
              style={styles.selectAll}
            >
              <NativeText style={styles.countText}>
                {t(chosen.size > 0 ? 'closetDetail.clear' : 'closetDetail.selectAll')}
              </NativeText>
            </Pressable>
          </View>
        ) : null}
      </View>
    );
    if (pieces.length === 0) {
      return (
        <View style={styles.flex}>
          {header}
          <Message
            title={t('closetDetail.emptyTitle')}
            text={t(editor ? 'closetDetail.emptyBody' : 'closetDetail.emptyBodyViewer')}
          />
        </View>
      );
    }
    return (
      <FlatList
        data={pieces}
        keyExtractor={(entry) => entry.product.id}
        numColumns={2}
        ListHeaderComponent={header}
        columnWrapperStyle={styles.row}
        contentContainerStyle={styles.grid}
        renderItem={({ item }) => (
          <PieceCard
            entry={item}
            width={cardWidth}
            meId={meId}
            chosen={chosen.has(item.product.id)}
            editor={editor}
            onOpen={() => onOpenPiece(item.product.id)}
            onToggle={() => toggle(item.product.id)}
            onRemove={() => remove(item.product.id)}
          />
        )}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetDetail.back')}
          onPress={onBack}
          style={styles.iconButton}
        >
          <Ionicons name="chevron-back" size={ICON_DP} color={colors.textPrimary} />
        </Pressable>
        <Text variant="title" accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {closet?.name ?? t('closetDetail.title')}
        </Text>
        {closet ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('closetDetail.more')}
            onPress={() => moreOptions(closet)}
            style={styles.iconButton}
          >
            <Ionicons name="ellipsis-horizontal" size={ICON_DP} color={colors.textPrimary} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.flex}>{body()}</View>
      {chosenPieces.length > 0 ? (
        <View style={styles.footer}>
          <Button
            label={t('closetDetail.add', { count: chosenPieces.length, total: formatPaise(total) })}
            busy={adding}
            disabled={adding}
            onPress={startAdding}
          />
        </View>
      ) : null}
      <SizesSheet
        pieces={askSizes}
        total={chosenPieces.length}
        onCancel={() => setAskSizes(null)}
        onAdd={(variantIds) => void addChosen(variantIds)}
      />
      {notice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="textOnBrand" style={styles.centered}>
            {notice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function PieceCard({
  entry,
  width,
  meId,
  chosen,
  editor,
  onOpen,
  onToggle,
  onRemove,
}: {
  entry: ClosetPiece;
  width: number;
  meId: string;
  chosen: boolean;
  editor: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const product = entry.product;
  const photo = photoUrls(product)[0];
  const price = priceLine(product, null);
  const canAdd = addable(product);
  const addedBy = !entry.addedBy
    ? t('closetDetail.addedByGone')
    : entry.addedBy.id === meId
      ? t('closetDetail.addedByYou')
      : t('closetDetail.addedBy', { name: entry.addedBy.firstName });
  return (
    <View style={[styles.card, { width }]}>
      <View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetDetail.open', { title: product.title })}
          onPress={onOpen}
          style={[styles.image, { width, height: Math.round(width * (196 / 173)) }, chosen ? styles.imageChosen : null]}
        >
          {photo ? <Image source={{ uri: photo }} contentFit="cover" style={StyleSheet.absoluteFill} /> : null}
        </Pressable>
        {editor ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('closetDetail.remove', { title: product.title })}
            onPress={onRemove}
            style={styles.removeButton}
          >
            <Ionicons name="close" size={REMOVE_DP} color={colors.textPrimary} />
          </Pressable>
        ) : null}
        {canAdd ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={t(chosen ? 'closetDetail.selected' : 'closetDetail.select', { title: product.title })}
            accessibilityState={{ checked: chosen }}
            onPress={onToggle}
            style={styles.checkTarget}
          >
            <View style={[styles.checkBox, chosen ? styles.checkBoxOn : null]}>
              {chosen ? <Ionicons name="checkmark" size={TICK_DP} color={colors.textOnBrand} /> : null}
            </View>
          </Pressable>
        ) : null}
      </View>
      <NativeText style={styles.brand} numberOfLines={1}>
        {brandLine(product)}
      </NativeText>
      <NativeText style={styles.name} numberOfLines={1}>
        {product.title}
      </NativeText>
      <View style={styles.prices}>
        <NativeText style={styles.price}>{formatPaise(price.pricePaise)}</NativeText>
        {price.mrpPaise ? (
          <>
            <NativeText style={styles.mrp}>{formatPaise(price.mrpPaise)}</NativeText>
            <NativeText style={styles.off}>{t('card.percentOff', { percent: price.discountPercent })}</NativeText>
          </>
        ) : null}
      </View>
      <NativeText style={styles.addedBy} numberOfLines={1}>
        {addedBy}
      </NativeText>
    </View>
  );
}

function Message({ title, text, children }: { title?: string; text: string; children?: ReactNode }) {
  return (
    <View style={styles.message}>
      {title ? (
        <Text variant="title" style={styles.centered}>
          {title}
        </Text>
      ) : null}
      <Text variant="bodyLarge" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {children}
    </View>
  );
}

// As in the screen: the header padded 12 8 0 4 with 48 buttons and the name 24/600; the members
// row on #F5F5F7 with 12 corners, 48 high, avatars 30 across overlapping 7; the count row 13; two
// columns 12 apart and 18 between rows; images 173 by 196 with 8 corners, a 2dp navy ring when
// chosen; remove a 36 white circle top left; the checkbox a 32 white circle top right; brand 11/700,
// name 14/600, price 14/600, MRP 12 struck, discount 12/700, "Added by" 12; the footer 52 navy.
const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingTop: 12, paddingRight: 4, paddingLeft: 4 },
  iconButton: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1 },
  listHead: { gap: 12, paddingBottom: 12 },
  members: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: colors.surfaceSoft,
  },
  avatars: { flexDirection: 'row' },
  avatar: {
    width: 30,
    height: 30,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.surfaceSoft,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarFirst: { backgroundColor: colors.brandDeep },
  avatarOverlap: { marginLeft: -7 },
  avatarText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 12 },
  peopleText: { flex: 1, color: colors.textPrimary, fontFamily: fontFamily.regular, fontSize: 14 },
  invite: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  inviteText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 13 },
  viewerNote: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  countRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  countText: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 13 },
  selectAll: { minHeight: 36, justifyContent: 'center' },
  grid: { paddingTop: 12, paddingHorizontal: PAD, paddingBottom: 24, gap: 18 },
  row: { gap: GAP },
  card: { gap: 2 },
  image: { borderRadius: 8, overflow: 'hidden', backgroundColor: colors.surface, marginBottom: 6 },
  imageChosen: { borderWidth: 2, borderColor: colors.brand },
  removeButton: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 36,
    height: 36,
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkTarget: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.borderControl,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkBoxOn: { borderColor: colors.brand, backgroundColor: colors.brand },
  brand: { color: colors.textTertiary, fontFamily: fontFamily.bold, fontSize: 11, letterSpacing: 0.2 },
  name: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  prices: { flexDirection: 'row', alignItems: 'baseline', gap: 5, flexWrap: 'wrap' },
  price: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
  mrp: { color: colors.placeholder, fontFamily: fontFamily.regular, fontSize: 12, textDecorationLine: 'line-through' },
  off: { color: colors.discountText, fontFamily: fontFamily.bold, fontSize: 12 },
  addedBy: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 12 },
  placeholder: { height: 260, margin: PAD, borderRadius: 12, backgroundColor: colors.surface },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: {
    paddingTop: 12,
    paddingHorizontal: PAD,
    paddingBottom: 24,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 110,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(17, 17, 17, 0.86)',
  },
});
