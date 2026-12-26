import { Image } from 'expo-image';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Alert, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import {
  AvatarStack,
  brandLine,
  Button,
  fontFamily,
  Icon,
  makeStyles,
  Masonry,
  photoUrls,
  priceLine,
  radii,
  ScreenHeader,
  SizesSheet,
  Text,
} from '../../../ui';
import { useCloset, useClosetChanges, type ClosetDetail, type ClosetPiece, type ClosetState } from '../api/closet';
import { useClosetDelete, useOtherClosetNames } from '../api/closetManage';
import { ClosetOptionsSheet } from '../components/ClosetOptionsSheet';
import { RenameClosetSheet } from '../components/RenameClosetSheet';
import { isShared } from '../domain/closetCard';
import {
  addableNow,
  canEdit,
  leaveOutInBag,
  myRole,
  peopleLine,
  selectionLink,
  splitForBag,
  tilePhotoHeight,
} from '../domain/closetDetail';

export interface ClosetDetailScreenProps {
  closetId: string;
  onBack: () => void;
  onOpenPiece: (productId: string) => void;
  onShare: () => void;
  /** Left (or deleted, as the last one in it): back to My Closets. */
  onLeft: () => void;
  /** Deleted by its owner from More options: back to My Closets. */
  onDeleted: () => void;
  /** Adds one of this size to the bag (the cart feature's, given by the route). */
  addVariant: (variantId: string) => Promise<{ ok: boolean; message: string }>;
  /** Something went in the bag: the route goes to it (S-28). */
  onAddedToBag: () => void;
  /** The sizes already in the person's bag (the cart feature's, given by the route). One line per size. */
  bagVariantIds: ReadonlySet<string>;
}

const NOTICE_MS = 3_000;
/** Under each photo: the brand, name, price and "Added by" lines and the gaps between them. */
const TILE_TEXT_DP = 90;
const ROW_GAP_DP = 16;

type Product = ClosetPiece['product'];

/**
 * One closet (S-24): who is in it with Invite, how many pieces and how many ticked, the pieces in
 * two staggered columns with who added each (change 10), remove, and Add to bag for the ticked ones
 * (change 9). Sizes are asked first where a piece has several; anything added goes straight to the
 * bag. More options: Rename, Delete and Leave.
 *
 * The bag holds one line per size: a piece whose every size still in stock is in it already cannot
 * be ticked (or counted, or picked a size for), and a size in it cannot be picked. A piece ticked
 * before it went in the bag is left out of the add, and the person told. Viewers see no remove and
 * no Invite; they can still add pieces to their own bag.
 *
 * More options: owners and editors rename the closet, which every member sees. Only the owner
 * deletes it, for everyone, after a confirmation. While Core answers, the screen says it is deleting
 * and takes nothing but Back. Then it goes back to My Closets and keeps showing the closet as it was
 * while it slides away, never as gone. Everyone can leave.
 *
 * Not in the design: the loading, empty, gone and failed states, the sizes sheet, "Clear" once every
 * piece is ticked, and what More options holds (plan D15).
 */
export function ClosetDetailScreen({
  closetId,
  onBack,
  onOpenPiece,
  onShare,
  onLeft,
  onDeleted,
  addVariant,
  onAddedToBag,
  bagVariantIds,
}: ClosetDetailScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const { state: live, refresh } = useCloset(closetId);
  const changes = useClosetChanges();
  const { deleteCloset, forget } = useClosetDelete();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [removing, setRemoving] = useState<ReadonlySet<string>>(new Set());
  const [askSizes, setAskSizes] = useState<Product[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  // The closet as it was when Core deleted it. From then on the screen shows this, whatever the
  // closet's query says: a closet missing from the cache, or gone on Core, is never shown as gone.
  const [deleted, setDeleted] = useState<{ closet: ClosetDetail; meId: string } | null>(null);
  // Delete was confirmed and Core has not answered. The ref turns away a second Delete at once,
  // before the screen has drawn the first.
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  // A Leave is on its way: a second one sends nothing.
  const leavingRef = useRef(false);
  // Still showing: a delete or leave answered after the person went back neither moves them nor
  // waits on this screen to clear the cache.
  const mounted = useRef(true);
  const otherNames = useOtherClosetNames(closetId, renaming);
  const state: ClosetState = deleted ? { kind: 'ready', ...deleted } : live;
  // Deleting or deleted: nothing here but Back does anything.
  const locked = deleting || deleted !== null;
  // Deleting holds the notice until Core answers.
  const shownNotice = deleting ? t('closetDetail.deleting') : notice;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);

  // The closet leaves the cache only once the screen has gone back and shows what it held, so its
  // query, still mounted while the screen slides away, has nothing to show as gone.
  useEffect(() => {
    if (deleted) forget(closetId);
  }, [deleted, closetId, forget]);

  const closet = state.kind === 'ready' ? state.closet : null;
  const meId = state.kind === 'ready' ? state.meId : '';
  const role = closet ? myRole(closet.members, meId) : null;
  const editor = canEdit(role);
  const pieces = closet ? closet.entries.filter((entry) => !removing.has(entry.product.id)) : [];
  // What is ticked and can still go in: counted, totalled and added. A ticked piece whose every size
  // left went in the bag since is left out, and named once the rest are in.
  const { add: chosenPieces, inBag: tickedInBag } = leaveOutInBag(
    pieces.map((entry) => entry.product).filter((product) => chosen.has(product.id)),
    bagVariantIds,
  );
  const total = chosenPieces.reduce((sum, product) => sum + priceLine(product, null).pricePaise, 0);
  // The one-size pieces that go in with the sized ones the sheet asks about.
  const oneSizeToAdd = splitForBag(chosenPieces).asIs;
  // The tiles draw from which are ticked and what is in the bag.
  const tileState = useMemo(() => ({ chosen, bagVariantIds }), [chosen, bagVariantIds]);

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

  /** Names the ticked pieces left out because they are in the bag already; null when none were. */
  function inBagNotice(inBag: readonly Product[]): string | null {
    const [first] = inBag;
    if (!first) return null;
    if (inBag.length > 1) return t('closetDetail.alreadyInBagMore', { title: first.title, count: inBag.length - 1 });
    return t('closetDetail.alreadyInBagOneSize', { title: first.title });
  }

  /** The money total in the sheet's button: the one-size pieces and the sizes picked. */
  function sheetTotalPaise(variantIds: string[]): number | null {
    let sum = oneSizeToAdd.reduce((paise, product) => paise + priceLine(product, null).pricePaise, 0);
    for (const [index, piece] of (askSizes ?? []).entries()) {
      const variant = piece.variants.find((option) => option.id === variantIds[index]);
      if (!variant) return null;
      sum += variant.pricePaise;
    }
    return sum;
  }

  /**
   * Puts the ticked pieces that can still go in the bag: one-size ones through the closet, the rest
   * by the size picked. Once anything went in, on to the bag.
   */
  async function addChosen(variantIds: string[]): Promise<void> {
    setAskSizes(null);
    setAdding(true);
    const add = splitForBag(chosenPieces).asIs;
    let added = 0;
    // Pieces, not calls: the closet adds its one-size pieces all together or not at all.
    let notAdded = 0;
    const failures: string[] = [];
    if (add.length > 0) {
      try {
        await changes.addToBag(
          closetId,
          add.map((product) => product.id),
        );
        added += add.length;
      } catch (raw) {
        const error = raw as AppError;
        notAdded += add.length;
        failures.push(t(error.kind === 'network' ? 'closetDetail.addOffline' : 'closetDetail.addFailed'));
      }
    }
    for (const variantId of variantIds) {
      const result = await addVariant(variantId);
      if (result.ok) added += 1;
      else {
        notAdded += 1;
        failures.push(result.message);
      }
    }
    setAdding(false);
    const leftOut = inBagNotice(tickedInBag);
    if (added === 0) {
      setNotice(failures[0] ?? leftOut ?? t('closetDetail.addFailed'));
      return;
    }
    setChosen(new Set());
    // Going on to the bag dismisses this screen, and a notice here would go with it. What did not
    // go in, and why, is told in a dialog, which stays.
    const why = [notAdded > 0 ? t('closetDetail.notAdded', { count: notAdded, reason: failures[0] }) : null, leftOut];
    const message = why.filter((line): line is string => line !== null).join('\n');
    if (message) Alert.alert(t('closetDetail.added', { count: added }), message);
    onAddedToBag();
  }

  /**
   * Asks the sizes first where a ticked piece needs one. Every piece here has some size left to
   * pick (addableNow), so the sheet can always be finished; with none to ask, adds at once.
   */
  function startAdding(): void {
    const { needSize } = splitForBag(chosenPieces);
    if (needSize.length > 0) setAskSizes(needSize);
    else void addChosen([]);
  }

  /**
   * Leaves the closet after asking, then goes back. A second Leave while the first is on its way
   * sends nothing; answered once the person has gone back on their own, they stay where they went.
   */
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
          onPress: () => {
            if (leavingRef.current) return;
            leavingRef.current = true;
            void changes.leave(closetId).then(
              () => {
                leavingRef.current = false;
                if (mounted.current) onLeft();
              },
              (error: AppError) => {
                leavingRef.current = false;
                if (!mounted.current) return;
                setNotice(t(error.kind === 'network' ? 'closetDetail.leaveOffline' : 'closetDetail.leaveFailed'));
              },
            );
          },
        },
      ],
    );
  }

  function confirmDelete(current: ClosetDetail): void {
    Alert.alert(
      t('closetDetail.deleteTitle'),
      t(isShared(current.members) ? 'closetDetail.deleteBodyShared' : 'closetDetail.deleteBody'),
      [
        { text: t('closetDetail.cancel'), style: 'cancel' },
        { text: t('closetDetail.delete'), style: 'destructive', onPress: () => void deleteNow(current) },
      ],
    );
  }

  /**
   * Deletes the closet on Core, then goes back; the cache forgets it once the screen has gone. A
   * second Delete while the first is on its way sends nothing. Answered once the person has gone
   * back on their own, the cache forgets the closet at once and they stay where they went.
   */
  async function deleteNow(current: ClosetDetail): Promise<void> {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await deleteCloset(closetId);
    } catch (raw) {
      deletingRef.current = false;
      if (!mounted.current) return;
      setDeleting(false);
      const error = raw as AppError;
      if (error.kind === 'core' && error.code === 'not_owner') {
        // The roles may have moved since the closet was read: read it again.
        setNotice(t('closetDetail.notOwner'));
        void refresh();
      } else {
        setNotice(t(error.kind === 'network' ? 'closetDetail.deleteOffline' : 'closetDetail.deleteFailed'));
      }
      return;
    }
    if (!mounted.current) {
      forget(closetId);
      return;
    }
    setDeleting(false);
    setDeleted({ closet: current, meId });
    onDeleted();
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
    const addableIds = pieces
      .filter((entry) => addableNow(entry.product, bagVariantIds))
      .map((entry) => entry.product.id);
    const link = selectionLink(addableIds, chosen);
    const header = (
      <View style={styles.listHead}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetDetail.membersLabel', { people: peopleText })}
          onPress={onShare}
          hitSlop={MEMBERS_SLOP}
          style={styles.members}
        >
          <AvatarStack
            names={current.members.map((member) => member.firstName)}
            size={AVATAR_DP}
            step={AVATAR_STEP_DP}
            ringColor="surface"
          />
          <NativeText style={styles.peopleText} numberOfLines={1}>
            {peopleText}
          </NativeText>
          {editor ? (
            <View style={styles.invite}>
              <Icon name="plus" size={INVITE_ICON_DP} color="textBrand" />
              <NativeText style={styles.inviteText}>{t('closetDetail.invite')}</NativeText>
            </View>
          ) : null}
        </Pressable>
        {editor ? null : <NativeText style={styles.viewerNote}>{t('closetDetail.viewerNote')}</NativeText>}
        {pieces.length > 0 ? (
          <View style={styles.countRow}>
            <NativeText style={styles.countText}>
              {chosenPieces.length > 0
                ? t('closetDetail.countSelected', { count: pieces.length, selected: chosenPieces.length })
                : t('closetDetail.count', { count: pieces.length })}
            </NativeText>
            {link ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setChosen(link === 'clear' ? new Set() : new Set(addableIds))}
                hitSlop={SELECT_ALL_SLOP}
              >
                <NativeText style={styles.selectAllText}>
                  {t(link === 'clear' ? 'closetDetail.clear' : 'closetDetail.selectAll')}
                </NativeText>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
    if (pieces.length === 0) {
      return (
        <View style={styles.flex}>
          <View style={styles.emptyHead}>{header}</View>
          <Message
            title={t('closetDetail.emptyTitle')}
            text={t(editor ? 'closetDetail.emptyBody' : 'closetDetail.emptyBodyViewer')}
          />
        </View>
      );
    }
    return (
      <Masonry
        data={pieces}
        keyExtractor={(entry) => entry.product.id}
        placement="parity"
        rowGap={ROW_GAP_DP}
        ListHeaderComponent={header}
        extraData={tileState}
        testID="closet-grid"
        renderItem={({ item, index, columnWidth }) => {
          const canAdd = addableNow(item.product, bagVariantIds);
          return (
            <PieceTile
              entry={item}
              photoHeight={tilePhotoHeight(index, columnWidth)}
              width={columnWidth}
              meId={meId}
              canAdd={canAdd}
              chosen={canAdd && chosen.has(item.product.id)}
              editor={editor}
              onOpen={() => onOpenPiece(item.product.id)}
              onToggle={() => toggle(item.product.id)}
              onRemove={() => remove(item.product.id)}
            />
          );
        }}
      />
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader
        title={closet?.name ?? t('closetDetail.title')}
        onBack={onBack}
        right={
          closet && !locked ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('closetDetail.more')}
              onPress={() => setOptionsOpen(true)}
              hitSlop={BOX_SLOP}
              style={styles.more}
            >
              <Icon name="more" size={MORE_ICON_DP} />
            </Pressable>
          ) : undefined
        }
      />
      {/* Locked, the body takes no touch and is hidden from screen readers, which pointerEvents
          does not stop. */}
      <View
        style={styles.flex}
        pointerEvents={locked ? 'none' : 'auto'}
        accessibilityElementsHidden={locked}
        importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'}
      >
        {body()}
      </View>
      {chosenPieces.length > 0 ? (
        <View style={styles.footer}>
          <Button
            label={t('closetDetail.add', { count: chosenPieces.length, total: formatPaise(total) })}
            busy={adding}
            disabled={adding || locked}
            onPress={startAdding}
          />
        </View>
      ) : null}
      <SizesSheet
        pieces={askSizes}
        total={oneSizeToAdd.length + (askSizes?.length ?? 0)}
        totalPaise={sheetTotalPaise}
        disabledVariantIds={bagVariantIds}
        onCancel={() => setAskSizes(null)}
        onAdd={(variantIds) => void addChosen(variantIds)}
      />
      {closet ? (
        <>
          <ClosetOptionsSheet
            visible={optionsOpen && !locked}
            onClose={() => setOptionsOpen(false)}
            closetName={closet.name}
            role={role}
            onRename={() => setRenaming(true)}
            onDelete={() => confirmDelete(closet)}
            onLeave={() => leave(closet)}
          />
          <RenameClosetSheet
            visible={renaming && !locked}
            onClose={() => setRenaming(false)}
            closetId={closetId}
            currentName={closet.name}
            shared={isShared(closet.members)}
            otherNames={otherNames}
            onRenamed={() => {
              setRenaming(false);
              setNotice(t('closetDetail.renamed'));
            }}
            onGone={() => {
              setRenaming(false);
              void refresh();
            }}
          />
        </>
      ) : null}
      {shownNotice ? (
        <View style={styles.notice} pointerEvents="none" accessibilityLiveRegion="polite">
          <Text variant="caption" color="toastText" style={styles.centered}>
            {shownNotice}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

function PieceTile({
  entry,
  photoHeight,
  width,
  meId,
  canAdd,
  chosen,
  editor,
  onOpen,
  onToggle,
  onRemove,
}: {
  entry: ClosetPiece;
  photoHeight: number;
  width: number;
  meId: string;
  /** It can be ticked: something of it can still go in the bag. */
  canAdd: boolean;
  chosen: boolean;
  editor: boolean;
  onOpen: () => void;
  onToggle: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  const product = entry.product;
  const photo = photoUrls(product)[0];
  const price = priceLine(product, null);
  const addedBy = !entry.addedBy
    ? t('closetDetail.addedByGone')
    : entry.addedBy.id === meId
      ? t('closetDetail.addedByYou')
      : t('closetDetail.addedBy', { name: entry.addedBy.firstName });
  return (
    <View style={{ width, minHeight: photoHeight + TILE_TEXT_DP }}>
      <View style={{ height: photoHeight }}>
        {/* Ticked: a ring 2 outside the photo, not over it. */}
        {chosen ? <View style={styles.ring} pointerEvents="none" testID={`chosen-${product.id}`} /> : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetDetail.open', { title: product.title })}
          onPress={onOpen}
          style={[styles.photo, { height: photoHeight }]}
        >
          {/* Keyed to the piece: a recycled cell shows nothing, not the last piece's photo, until this loads. */}
          {photo ? (
            <Image
              source={{ uri: photo }}
              recyclingKey={product.id}
              contentFit="cover"
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </Pressable>
        {editor ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('closetDetail.remove', { title: product.title })}
            onPress={onRemove}
            hitSlop={REMOVE_SLOP}
            style={styles.remove}
          >
            <Icon name="x" size={REMOVE_ICON_DP} />
          </Pressable>
        ) : null}
        {canAdd ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityLabel={t(chosen ? 'closetDetail.selected' : 'closetDetail.select', { title: product.title })}
            accessibilityState={{ checked: chosen }}
            onPress={onToggle}
            hitSlop={BOX_SLOP}
            style={styles.tickTarget}
          >
            <View style={styles.tickCircle}>
              <View style={[styles.tickBox, chosen ? styles.tickBoxOn : null]}>
                {chosen ? <Icon name="check" size={TICK_ICON_DP} weight={3} color="textOnBrand" /> : null}
              </View>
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
      <NativeText style={styles.price}>{formatPaise(price.pricePaise)}</NativeText>
      <NativeText style={styles.addedBy} numberOfLines={1}>
        {addedBy}
      </NativeText>
    </View>
  );
}

function Message({ title, text, children }: { title?: string; text: string; children?: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.message}>
      {title ? (
        <Text variant="title" style={styles.centered}>
          {title}
        </Text>
      ) : null}
      <Text variant="body" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {children}
    </View>
  );
}

const MORE_ICON_DP = 24;
const AVATAR_DP = 26;
const AVATAR_STEP_DP = 18;
const INVITE_ICON_DP = 16;
const REMOVE_ICON_DP = 16;
const TICK_ICON_DP = 14;
const PHOTO_RADIUS_DP = 8;
/** The ring sits 2 outside the photo, so its corners are 2 rounder. */
const RING_RADIUS_DP = 10;
/** 40 boxes keep the 48 touch target. */
const BOX_SLOP = 4;
/** The members row is 44 high. */
const MEMBERS_SLOP = { top: 2, bottom: 2 } as const;
/** "Select all" is a 17-high line; this makes it 48 high. */
const SELECT_ALL_SLOP = { top: 16, bottom: 15, left: 8, right: 8 } as const;
const REMOVE_SLOP = 6;

// As in S-24: More in a 40 box at x330; the members row 14 below the header (y72), 358 by 44 with 12
// corners, faces 26 across, 18 apart, from 12 in, the names 24 after them in 15/400 and Invite 14/600
// with a 16 plus; the count row 20 below in 14 and the grid 11 below that; photos with 8 corners,
// then the brand 12/600 at +8, the name 14/600 at +25, the price 15/600 at +47 and "Added by" 13/400 at
// +69; Remove a 36 circle at (6,6) with a 16 X; the tick a 32 circle 8 in from the top right holding a
// 22 box; the footer on the screen's background (white; #0E0B09 in dark) with the 54 button 12 below its top and 24 above its bottom.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  flex: { flex: 1 },
  more: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  listHead: { paddingTop: 14, paddingBottom: 11 },
  emptyHead: { paddingHorizontal: 16 },
  members: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingLeft: 12,
    paddingRight: 2,
    borderRadius: radii.md,
    backgroundColor: c.surface,
  },
  peopleText: {
    flex: 1,
    marginLeft: 24,
    color: c.textPrimary,
    fontFamily: fontFamily.regular,
    fontSize: 15,
    lineHeight: 18,
  },
  invite: { flexDirection: 'row', alignItems: 'center', gap: 4, height: 28, paddingHorizontal: 6 },
  inviteText: { color: c.textBrand, fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 17 },
  viewerNote: {
    marginTop: 12,
    color: c.textTertiary,
    fontFamily: fontFamily.regular,
    fontSize: 13,
    lineHeight: 16,
  },
  countRow: { marginTop: 20, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  countText: {
    flexShrink: 1,
    color: c.textSecondary,
    fontFamily: fontFamily.regular,
    fontSize: 14,
    lineHeight: 17,
  },
  selectAllText: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 17 },
  photo: { borderRadius: PHOTO_RADIUS_DP, overflow: 'hidden', backgroundColor: c.cardPlaceholder },
  ring: {
    position: 'absolute',
    top: -2,
    left: -2,
    right: -2,
    bottom: -2,
    borderRadius: RING_RADIUS_DP,
    borderWidth: 2,
    borderColor: c.brand,
  },
  remove: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 36,
    height: 36,
    borderRadius: radii.pill,
    backgroundColor: c.photoControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // A 40 target centred on the 32 circle, which sits 8 from the top and right.
  tickTarget: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 40,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickCircle: {
    width: 32,
    height: 32,
    borderRadius: radii.pill,
    backgroundColor: c.photoControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickBox: {
    width: 22,
    height: 22,
    borderRadius: radii.sm,
    borderWidth: 1.5,
    borderColor: c.borderControl,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tickBoxOn: { borderColor: c.brand, backgroundColor: c.brand },
  brand: { marginTop: 8, color: c.textTertiary, fontFamily: fontFamily.semibold, fontSize: 12, lineHeight: 15 },
  name: { marginTop: 2, color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14, lineHeight: 17 },
  price: { marginTop: 5, color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15, lineHeight: 18 },
  addedBy: { marginTop: 4, color: c.textTertiary, fontFamily: fontFamily.regular, fontSize: 13, lineHeight: 16 },
  placeholder: { height: 260, margin: 16, borderRadius: radii.md, backgroundColor: c.surface },
  message: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
  footer: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 24, backgroundColor: c.background },
  notice: {
    position: 'absolute',
    left: 32,
    right: 32,
    bottom: 110,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    backgroundColor: c.toast,
  },
}));
