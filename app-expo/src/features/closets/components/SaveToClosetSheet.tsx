import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text as NativeText, View } from 'react-native';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import { Button, colors, fontFamily, photoUrls, priceLine, Text, type CardProduct } from '../../../ui';
import { useClosetAddItem, useClosets, type ClosetSummary } from '../api/closets';
import { coverPhotos, initial, isShared } from '../domain/closetCard';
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
  /** Closed: saved, or not (closed, or the back button). */
  onDone: (result: SaveResult) => void;
}

const CLOSE_DP = 22;
const TICK_DP = 16;
const AVATARS_SHOWN = 3;

/**
 * Save to closet (design screen "SaveToCloset"): the piece with its price, the person's closets to
 * tick (those they can add to; ones already holding it show as saved), New closet, and Save to N
 * closets. Used for the down-swipe on Discover, Add to closet on Liked and Move to closet in the bag.
 */
export function SaveToClosetSheet({ product, onDone }: SaveToClosetSheetProps) {
  const { t } = useTranslation();
  const { state, refresh } = useClosets();
  const addItem = useClosetAddItem();
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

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

  const price = product ? priceLine(product, null) : null;
  const photo = product ? photoUrls(product)[0] : undefined;

  return (
    <Modal
      visible={product !== null}
      transparent
      animationType="slide"
      onRequestClose={() => {
        if (!busy) finish(NOT_SAVED);
      }}
      statusBarTranslucent
    >
      <View style={styles.root}>
        <Pressable
          style={styles.scrim}
          onPress={() => {
            if (!busy) finish(NOT_SAVED);
          }}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.grabber} />
          <View style={styles.head}>
            {photo ? (
              <Image source={{ uri: photo }} contentFit="cover" style={styles.thumb} />
            ) : (
              <View style={styles.thumb} />
            )}
            <View style={styles.headText}>
              <NativeText style={styles.title} accessibilityRole="header">
                {t('saveToCloset.title')}
              </NativeText>
              {product && price ? (
                <NativeText style={styles.priceLine} numberOfLines={1}>
                  {product.title} · {formatPaise(price.pricePaise)}
                  {price.mrpPaise ? (
                    <>
                      {' '}
                      <NativeText style={styles.mrp}>{formatPaise(price.mrpPaise)}</NativeText>{' '}
                      <NativeText style={styles.off}>
                        {t('card.percentOff', { percent: price.discountPercent })}
                      </NativeText>
                    </>
                  ) : null}
                </NativeText>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('saveToCloset.close')}
              disabled={busy}
              onPress={() => finish(NOT_SAVED)}
              style={styles.close}
            >
              <Ionicons name="close" size={CLOSE_DP} color={colors.textPrimary} />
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
              {closets.map((closet) => {
                const already = holds(closet);
                const on = already || chosen.has(closet.id);
                return (
                  <Pressable
                    key={closet.id}
                    accessibilityRole="checkbox"
                    accessibilityLabel={
                      already
                        ? `${closet.name}. ${t('saveToCloset.already')}`
                        : t('saveToCloset.choose', { name: closet.name })
                    }
                    accessibilityState={{ checked: on, disabled: already || busy }}
                    disabled={already || busy}
                    onPress={() => toggle(closet.id)}
                    style={styles.row}
                  >
                    <Cover closet={closet} />
                    <View style={styles.rowText}>
                      <NativeText style={styles.name} numberOfLines={1}>
                        {closet.name}
                      </NativeText>
                      <View style={styles.meta}>
                        {isShared(closet.members) ? (
                          <View style={styles.avatars}>
                            {closet.members.slice(0, AVATARS_SHOWN).map((member, index) => (
                              <View
                                key={member.id}
                                style={[styles.avatar, index === 0 ? styles.avatarFirst : styles.avatarOverlap]}
                              >
                                <NativeText style={styles.avatarText}>{initial(member.firstName)}</NativeText>
                              </View>
                            ))}
                          </View>
                        ) : (
                          <Ionicons name="lock-closed-outline" size={13} color={colors.textTertiary} />
                        )}
                        <NativeText style={styles.metaText}>
                          {already ? t('saveToCloset.already') : t('saveToCloset.items', { count: closet.itemCount })}
                        </NativeText>
                      </View>
                    </View>
                    <View style={[styles.box, on ? styles.boxOn : null, already ? styles.boxAlready : null]}>
                      {on ? <Ionicons name="checkmark" size={TICK_DP} color={colors.textOnBrand} /> : null}
                    </View>
                  </Pressable>
                );
              })}
              {state.kind === 'ready' ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('saveToCloset.new')}
                  disabled={busy}
                  onPress={() => setCreating(true)}
                  style={[styles.row, styles.newRow]}
                >
                  <View style={styles.newTile}>
                    <Ionicons name="add" size={22} color={colors.textPrimary} />
                  </View>
                  <NativeText style={styles.name}>{t('saveToCloset.new')}</NativeText>
                </Pressable>
              ) : null}
            </ScrollView>
          )}

          {message ? (
            <Text variant="caption" color="danger" accessibilityRole="alert">
              {message}
            </Text>
          ) : null}
          <Button
            label={t('saveToCloset.save', { count: chosen.size })}
            busy={busy}
            disabled={busy || chosen.size === 0}
            onPress={() => void save()}
          />
        </View>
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
    </Modal>
  );
}

function Cover({ closet }: { closet: ClosetSummary }) {
  return (
    <View style={styles.cover}>
      {coverPhotos(closet.items).map((url, index) =>
        url ? (
          <Image key={index} source={{ uri: url }} contentFit="cover" style={styles.tile} />
        ) : (
          <View key={index} style={[styles.tile, styles.blank]} />
        ),
      )}
    </View>
  );
}

// As in the screen: the sheet with 20 top corners and a grabber; the piece's thumbnail 44 by 58
// with 12 corners, the title 19/600, the price line 13; rows 60 high with a 48 cover of four
// tiles (8 corners), the name 15/600, the meta 13 with 20 avatars or a lock, and a 22 checkbox;
// New closet a dashed 48 tile over a 1dp line; Save a 52 navy button.
const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(17, 17, 17, 0.5)' },
  sheet: {
    maxHeight: '88%',
    backgroundColor: colors.background,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 12,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 999, backgroundColor: colors.sheetHandle },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  thumb: { width: 44, height: 58, borderRadius: 12, backgroundColor: colors.surface },
  headText: { flex: 1, gap: 2 },
  title: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 19 },
  priceLine: { color: colors.textSecondary, fontFamily: fontFamily.regular, fontSize: 13 },
  mrp: { color: colors.placeholder, textDecorationLine: 'line-through' },
  off: { color: colors.discountText, fontFamily: fontFamily.bold },
  close: { width: 40, height: 40, marginRight: -8, alignItems: 'center', justifyContent: 'center' },
  list: { flexGrow: 0 },
  none: { paddingVertical: 8 },
  inline: { gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 60, paddingVertical: 6 },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  cover: { width: 48, height: 48, flexDirection: 'row', flexWrap: 'wrap', gap: 3, borderRadius: 8, overflow: 'hidden' },
  tile: { width: 22.5, height: 22.5 },
  blank: { backgroundColor: colors.surface },
  name: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 15 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  avatars: { flexDirection: 'row' },
  avatar: {
    width: 20,
    height: 20,
    borderRadius: 999,
    borderWidth: 2,
    borderColor: colors.background,
    backgroundColor: colors.brand,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarFirst: { backgroundColor: colors.brandDeep },
  avatarOverlap: { marginLeft: -5 },
  avatarText: { color: colors.textOnBrand, fontFamily: fontFamily.semibold, fontSize: 9 },
  metaText: { color: colors.textTertiary, fontFamily: fontFamily.regular, fontSize: 13 },
  box: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: colors.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxOn: { borderColor: colors.brand, backgroundColor: colors.brand },
  boxAlready: { opacity: 0.45 },
  newRow: { borderTopWidth: 1, borderTopColor: colors.border, marginTop: 6 },
  newTile: {
    width: 48,
    height: 48,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.borderControl,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
