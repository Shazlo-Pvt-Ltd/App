import { Image } from 'expo-image';
import { useState } from 'react';
import { Pressable, ScrollView, Text as NativeText, View } from 'react-native';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import {
  AvatarStack,
  BottomSheet,
  Button,
  Divider,
  fontFamily,
  Icon,
  makeStyles,
  photoUrls,
  priceLine,
  radii,
  Text,
  type CardProduct,
} from '../../../ui';
import { useClosetAddItem, useClosets, type ClosetSummary } from '../api/closets';
import { coverPhotos, isShared } from '../domain/closetCard';
import { canEdit, myRole } from '../domain/closetDetail';
import { NewClosetSheet } from './NewClosetSheet';

export interface SaveResult {
  saved: boolean;
  /** How many closets it went into, and the closet's name when it was one. */
  count: number;
  name: string | null;
  /** What to tell the person ("Saved to Diwali looks"); null when nothing was saved. */
  message: string | null;
}

const NOT_SAVED: SaveResult = { saved: false, count: 0, name: null, message: null };

export interface SaveToClosetSheetProps {
  /** The piece to save; null hides the sheet. */
  product: CardProduct | null;
  /** Closed: saved, or not (closed, the scrim, or the back button). */
  onDone: (result: SaveResult) => void;
}

const CLOSE_DP = 24;
/** The 40 close box keeps the 48 touch target. */
const CLOSE_SLOP = { top: 4, right: 4, bottom: 4, left: 4 };
const LOCK_DP = 14;
const TICK_DP = 15;
const PLUS_DP = 22;

/**
 * Save to closet (S-17): the piece with its price, the person's closets to tick (those they can add
 * to; ones already holding it show ticked and fixed), New closet, and Save to N closets. Used for the
 * down-swipe on Discover, Add to closet on Liked and Move to closet in the bag.
 */
export function SaveToClosetSheet({ product, onDone }: SaveToClosetSheetProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  // Only while open: hidden, it is on screens guests see too, and Core refuses a guest's closets.
  const { state, refresh } = useClosets(product !== null);
  const addItem = useClosetAddItem();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Closets the person only views are left out: they cannot add to them.
  const closets =
    state.kind === 'ready' ? state.closets.filter((closet) => canEdit(myRole(closet.members, state.meId))) : [];
  const holds = (closet: ClosetSummary) => (product ? closet.items.some((item) => item.id === product.id) : false);

  function finish(result: SaveResult): void {
    setChosen(new Set());
    setMessage(null);
    setBusy(false);
    onDone(result);
  }

  function toggle(closetId: string): void {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(closetId)) next.delete(closetId);
      else next.add(closetId);
      return next;
    });
  }

  async function save(): Promise<void> {
    if (!product || chosen.size === 0) return;
    setBusy(true);
    setMessage(null);
    const ids = [...chosen];
    try {
      await addItem(ids, product.id);
      const name = ids.length === 1 ? (closets.find((closet) => closet.id === ids[0])?.name ?? null) : null;
      finish({
        saved: true,
        count: ids.length,
        name,
        message: name ? t('saveToCloset.saved', { count: 1, name }) : t('saveToCloset.saved', { count: ids.length }),
      });
    } catch (raw) {
      setBusy(false);
      const error = raw as AppError;
      setMessage(
        t(
          error.kind === 'network'
            ? 'saveToCloset.offline'
            : error.code === 'closet_full'
              ? 'saveToCloset.full'
              : error.code === 'closet_read_only'
                ? 'saveToCloset.readOnly'
                : 'saveToCloset.failed',
        ),
      );
    }
  }

  // The design shows the title and the price only: no MRP or % off here.
  const price = product ? formatPaise(priceLine(product, null).pricePaise) : null;
  const photo = product ? photoUrls(product)[0] : undefined;

  return (
    <BottomSheet
      visible={product !== null}
      onClose={() => finish(NOT_SAVED)}
      dismissable={!busy}
      accessibilityLabel={t('saveToCloset.title')}
      testID="save-to-closet-sheet"
    >
      <View style={styles.content}>
        <View style={styles.head}>
          {photo ? (
            <Image source={{ uri: photo }} contentFit="cover" style={styles.thumb} />
          ) : (
            <View style={styles.thumb} />
          )}
          <View style={styles.headText}>
            <Text variant="heading" accessibilityRole="header">
              {t('saveToCloset.title')}
            </Text>
            {product && price ? (
              <Text variant="bodySmall" color="textSecondary" numberOfLines={1} style={styles.piece}>
                {t('saveToCloset.piece', { title: product.title, price })}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('saveToCloset.close')}
            disabled={busy}
            onPress={() => finish(NOT_SAVED)}
            hitSlop={CLOSE_SLOP}
            style={styles.close}
          >
            <Icon name="x" size={CLOSE_DP} color="textPrimary" />
          </Pressable>
        </View>

        {state.kind === 'failed' ? (
          <View style={styles.inline}>
            <Text variant="body" color="textSecondary">
              {t('saveToCloset.loadFailed')}
            </Text>
            <Button label={t('saveToCloset.tryAgain')} variant="secondary" onPress={state.retry} />
          </View>
        ) : (
          <ScrollView style={styles.list}>
            {state.kind === 'ready' && closets.length === 0 ? (
              <Text variant="body" color="textSecondary" style={styles.none}>
                {t('saveToCloset.none')}
              </Text>
            ) : null}
            {closets.map((closet, index) => {
              const already = holds(closet);
              return (
                <ClosetRow
                  key={closet.id}
                  closet={closet}
                  first={index === 0}
                  already={already}
                  on={already || chosen.has(closet.id)}
                  disabled={already || busy}
                  onPress={() => toggle(closet.id)}
                />
              );
            })}
            {state.kind === 'ready' ? (
              <>
                <Divider style={styles.divider} />
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('saveToCloset.new')}
                  disabled={busy}
                  onPress={() => setCreating(true)}
                  style={styles.newRow}
                >
                  <View style={styles.newTile}>
                    <Icon name="plus" size={PLUS_DP} color="textPrimary" />
                  </View>
                  <NativeText style={styles.newLabel}>{t('saveToCloset.new')}</NativeText>
                </Pressable>
              </>
            ) : null}
          </ScrollView>
        )}

        {message ? (
          <Text variant="caption" color="danger" accessibilityRole="alert" style={styles.message}>
            {message}
          </Text>
        ) : null}
        <Button
          label={t('saveToCloset.save', { count: chosen.size })}
          busy={busy}
          disabled={busy || chosen.size === 0}
          onPress={() => void save()}
          style={styles.save}
        />
      </View>
      <NewClosetSheet
        visible={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false);
          // The new closet shows in the list (it is asked for again) and is ticked.
          setChosen((current) => new Set(current).add(id));
          refresh();
        }}
        onUnsure={refresh}
        // Every closet in My Closets, those only viewed too: a new one may not repeat their names.
        takenNames={state.kind === 'ready' ? state.closets.map((closet) => closet.name) : []}
      />
    </BottomSheet>
  );
}

interface ClosetRowProps {
  closet: ClosetSummary;
  first: boolean;
  /** Already holds the piece: ticked, and cannot be unticked. */
  already: boolean;
  on: boolean;
  disabled: boolean;
  onPress: () => void;
}

/** One closet to tick: its mosaic, name, who is in it or a lock, and the checkbox. */
function ClosetRow({ closet, first, already, on, disabled, onPress }: ClosetRowProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const shared = isShared(closet.members);
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={
        already ? `${closet.name}. ${t('saveToCloset.already')}` : t('saveToCloset.choose', { name: closet.name })
      }
      accessibilityState={{ checked: on, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, first ? null : styles.rowAfter]}
    >
      <View style={styles.mosaic} testID={`save-to-closet-mosaic-${closet.id}`}>
        {coverPhotos(closet.items).map((url, index) =>
          url ? (
            <Image key={index} source={{ uri: url }} contentFit="cover" style={styles.mosaicTile} />
          ) : (
            <View key={index} style={[styles.mosaicTile, styles.blank]} />
          ),
        )}
      </View>
      <View style={styles.rowText}>
        <NativeText style={styles.name} numberOfLines={1}>
          {closet.name}
        </NativeText>
        <View style={styles.meta}>
          {shared ? (
            <AvatarStack
              names={closet.members.map((member) => member.firstName)}
              size={18}
              step={13}
              ringColor="card"
              max={3}
            />
          ) : (
            <Icon name="lock" size={LOCK_DP} color="textTertiary" />
          )}
          <Text
            variant="bodySmall"
            color="textTertiary"
            numberOfLines={1}
            style={[styles.metaText, shared ? styles.metaAfterAvatars : styles.metaAfterLock]}
          >
            {already ? t('saveToCloset.already') : t('saveToCloset.items', { count: closet.itemCount })}
          </Text>
        </View>
      </View>
      <View
        style={[styles.box, on ? styles.boxOn : null, already ? styles.boxAlready : null]}
        testID={`save-to-closet-box-${closet.id}`}
      >
        {on ? <Icon name="check" size={TICK_DP} color="textOnBrand" /> : null}
      </View>
    </Pressable>
  );
}

// As in S-17, under the shared sheet's grabber: the head 11 below it, a 44 by 58 photo with 6
// corners, 12 to the title 19/600 and, 3 below, the title and price 14/400 on one line; the close
// box 40 at the right inset with a 24 cross. The rows start 24 below the photo, 52 high and 9 apart:
// a 44 mosaic with 6 corners (four 21 photos 2 apart), 16 to the name 16/600, the meta 3 below it,
// and a 22 checkbox. The divider 11 below the last row, New closet 7 below it (a dashed 48 tile, 15
// to its 16/500 label), and Save 54 high 16 below, 24 from the bottom.
const useStyles = makeStyles((c) => ({
  content: { flexShrink: 1, paddingTop: 11, paddingHorizontal: 16, paddingBottom: 24 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  thumb: { width: 44, height: 58, borderRadius: 6, backgroundColor: c.surface },
  headText: { flex: 1, minWidth: 0, alignSelf: 'flex-start', paddingTop: 10 },
  piece: { marginTop: 3, lineHeight: 17 },
  close: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  list: { flexGrow: 0, flexShrink: 1, marginTop: 24 },
  none: { paddingVertical: 8 },
  inline: { gap: 8, marginTop: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 52 },
  rowAfter: { marginTop: 9 },
  mosaic: {
    width: 44,
    height: 44,
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 2,
    borderRadius: 6,
    overflow: 'hidden',
    // The gaps between the photos: white in light, #0E0B09 in dark (sheets.md S-17 correction).
    backgroundColor: c.background,
  },
  mosaicTile: { width: 21, height: 21 },
  blank: { backgroundColor: c.surface },
  rowText: { flex: 1, minWidth: 0 },
  name: { color: c.textPrimary, fontFamily: fontFamily.semibold, fontSize: 16, lineHeight: 20 },
  meta: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  metaText: { flexShrink: 1, lineHeight: 17 },
  metaAfterAvatars: { marginLeft: 7 },
  metaAfterLock: { marginLeft: 6 },
  box: {
    width: 22,
    height: 22,
    borderRadius: radii.sm,
    borderWidth: 1.5,
    borderColor: c.borderControl,
    backgroundColor: c.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { borderColor: c.brand, backgroundColor: c.brand },
  boxAlready: { opacity: 0.45 },
  divider: { marginTop: 11 },
  newRow: { flexDirection: 'row', alignItems: 'center', gap: 15, minHeight: 48, marginTop: 7 },
  newTile: {
    width: 48,
    height: 48,
    borderRadius: radii.size,
    borderWidth: 1.2,
    borderStyle: 'dashed',
    borderColor: c.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newLabel: { color: c.textPrimary, fontFamily: fontFamily.medium, fontSize: 16, lineHeight: 20 },
  message: { marginTop: 12 },
  save: { marginTop: 16 },
}));
