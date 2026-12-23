import { Image } from 'expo-image';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { dayLabel } from '../../../lib/dates';
import { useTranslation } from '../../../lib/i18n';
import { formatPaise } from '../../../lib/money';
import {
  Button,
  CheckboxMark,
  Divider,
  fontFamily,
  Icon,
  makeStyles,
  Radio,
  radii,
  ScreenHeader,
  Text,
  useColors,
} from '../../../ui';
import { useOrder, type OrderDetail } from '../api/order';
import { useOrderStatusCheck, useReturnRequest } from '../api/returnRequest';
import {
  canReturn,
  refusalOf,
  refusals,
  returnAlreadyOpen,
  RETURN_REASONS,
  returnsOpenUntil,
  type Refusal,
  type ReturnReasonKey,
} from '../domain/returns';

export interface ReturnItemsScreenProps {
  orderId: string;
  onBack: () => void;
  /** The request was sent: back to the order, which now reads Return requested. */
  onDone: () => void;
}

type Piece = OrderDetail['items'][number];

/** idle: the form can change. sending: a request (or the check after a lost answer) is on its way. */
type Phase = 'idle' | 'sending' | 'sent';

interface Message {
  text: string;
  tone: 'info' | 'error';
}

const NOTE_ICON_DP = 14;
/** The date's place in the intro, so it can be set in bold whatever the language puts around it. */
const DATE_MARK = '\u0000';

/**
 * Return items (S-37): tick the pieces to send back, pick one of four reasons, Request return.
 *
 * Until Core says which pieces can go back (core-asks P1 #3), every piece of a delivered order is
 * listed, the intro has no date and the reason goes as its English label. Pieces Core refuses are
 * unticked, cannot be ticked again and get a note under the list; the others stay ticked. A one-piece
 * order starts ticked; no reason is preselected. The request is never resent: after a lost answer
 * the order is read again, and if the return went through the screen closes as if it had answered.
 * When that read fails too and the person taps again, Core refuses the second request because the
 * first one opened the return (invalid_transition from return_requested): that closes it the same way.
 * Core takes one return an order: once the shop accepts it the order is closed to another, so an order
 * of several pieces says to tick everything now.
 * Not in the design: that line, the loading, failed and closed states, and the line above the button.
 */
export function ReturnItemsScreen({ orderId, onBack, onDone }: ReturnItemsScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const { state, refresh } = useOrder(orderId);
  const requestReturn = useReturnRequest();
  const checkStatus = useOrderStatusCheck();
  /** The person's ticks; null until they change one, so a one-piece order can start ticked. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [reason, setReason] = useState<ReturnReasonKey | null>(null);
  const [refused, setRefused] = useState<Readonly<Record<string, Refusal>>>({});
  const [phase, setPhase] = useState<Phase>('idle');
  const [message, setMessage] = useState<Message | null>(null);
  /** Set from the first tap until the answer is handled, so a second tap before the re-render sends nothing. */
  const inFlight = useRef(false);
  /** False once the person has left: an answer that comes later must not lead back a second time. */
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const order = state.kind === 'ready' ? state.order : null;
  const now = new Date();
  const ticked = order
    ? order.items
        .filter((item) => (picked ? picked.has(item.id) : order.items.length === 1))
        .filter((item) => refusalOf(item, refused, now) === null)
        .map((item) => item.id)
    : [];
  // While a request is out, its answer moves the order to Return requested: keep the form until it
  // closes, rather than flash the "already open" state.
  const showForm = order !== null && (phase !== 'idle' || canReturn(order.status));
  const locked = phase !== 'idle';

  function toggle(id: string): void {
    if (locked) return;
    const next = new Set(ticked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  function finish(): void {
    // Left with Back while the request was out: the order already shows the answer, so stay put.
    if (!mounted.current) return;
    setPhase('sent');
    onDone();
  }

  async function send(current: OrderDetail): Promise<void> {
    const chosen = RETURN_REASONS.find((candidate) => candidate.key === reason);
    if (!chosen || ticked.length === 0 || locked || inFlight.current) return;
    inFlight.current = true;
    setPhase('sending');
    setMessage(null);
    try {
      await requestReturn(current.id, ticked, chosen.value);
    } catch (caught) {
      await failed(current, caught as AppError);
      return;
    } finally {
      inFlight.current = false;
    }
    finish();
  }

  async function failed(current: OrderDetail, error: AppError): Promise<void> {
    if (error.kind === 'network' || error.kind === 'server') {
      // The request may have gone through with its answer lost. Never resend: ask how it stands.
      const status = await checkStatus(current.id);
      if (status === 'RETURN_REQUESTED') {
        finish();
        return;
      }
      setPhase('idle');
      setMessage({ text: t('returns.unknown'), tone: 'error' });
      return;
    }
    const code = error.kind === 'core' ? error.code : 'unexpected';
    if (code === 'invalid_transition') {
      if (returnAlreadyOpen(error.extra)) {
        // A request whose answer was lost went through, and this tap was its resend. Read the order,
        // so the order screen shows Return requested, then close as if Core had answered.
        await checkStatus(current.id);
        finish();
        return;
      }
      // The shop or another phone moved it: show how it stands now. The button stays busy until the
      // order is read, as a tap in between would send nothing.
      setMessage({ text: t('returns.noLonger'), tone: 'error' });
      await refresh();
      setPhase('idle');
      return;
    }
    setPhase('idle');
    switch (code) {
      case 'return_not_allowed': {
        const found = refusals(error.extra);
        const all = { ...refused, ...found };
        setRefused(all);
        setPicked(new Set(ticked.filter((id) => !Object.hasOwn(found, id))));
        const anyLeft = current.items.some((item) => refusalOf(item, all, now) === null);
        if (Object.keys(found).length === 0) setMessage({ text: t('returns.failed'), tone: 'error' });
        else if (anyLeft) setMessage({ text: t('returns.someRefused'), tone: 'info' });
        else setMessage({ text: t('returns.noLonger'), tone: 'error' });
        return;
      }
      case 'validation_error':
        setMessage({ text: t('returns.pickBoth'), tone: 'error' });
        return;
      case 'not_found':
        setMessage({ text: t('orderDetail.gone'), tone: 'error' });
        return;
      case 'rate_limited':
        setMessage({ text: t('returns.rateLimited'), tone: 'error' });
        return;
      default:
        setMessage({ text: t('returns.failed'), tone: 'error' });
    }
  }

  function body() {
    if (state.kind === 'loading') {
      return (
        <View style={styles.center}>
          <ActivityIndicator color={c.brand} accessibilityLabel={t('returns.loading')} testID="return-loading" />
        </View>
      );
    }
    if (state.kind === 'failed') {
      return (
        <Notice text={t(state.offline ? 'orderDetail.offline' : 'orderDetail.loadFailed')}>
          <Button label={t('orderDetail.tryAgain')} variant="secondary" onPress={state.retry} />
        </Notice>
      );
    }
    const back = <Button label={t('common.back')} variant="secondary" onPress={onBack} />;
    if (state.kind === 'gone') return <Notice text={t('orderDetail.gone')}>{back}</Notice>;
    if (!showForm) {
      const closed = state.order.status === 'RETURN_REQUESTED' ? 'returns.alreadyOpen' : 'returns.notDelivered';
      return <Notice text={t(closed)}>{back}</Notice>;
    }
    const current = state.order;
    const notes = current.items.flatMap((item) => {
      const why = refusalOf(item, refused, now);
      return why === null ? [] : [{ item, why }];
    });
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Intro until={returnsOpenUntil(current.items)} />
        {current.items.length > 1 ? (
          <Text variant="caption" color="textTertiary" style={styles.once}>
            {t('returns.once')}
          </Text>
        ) : null}
        <View style={styles.pieces}>
          {current.items.map((item) => (
            <PieceRow
              key={item.id}
              item={item}
              checked={ticked.includes(item.id)}
              refusal={refusalOf(item, refused, now)}
              locked={locked}
              onToggle={() => toggle(item.id)}
            />
          ))}
        </View>
        <Divider style={styles.divider} />
        {notes.length > 0 ? (
          <View style={styles.notes} testID="return-notes">
            {notes.map(({ item, why }) => (
              <View key={item.id} style={styles.note}>
                <Icon name="info" size={NOTE_ICON_DP} color="textTertiary" />
                <Text variant="caption" color="textTertiary" style={styles.noteText}>
                  {t(noteKey(why), { title: item.title })}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        <Text
          variant="heading"
          accessibilityRole="header"
          style={[styles.reasonTitle, notes.length > 0 ? styles.reasonTitleAfterNotes : null]}
        >
          {t('returns.reasonTitle')}
        </Text>
        <View style={styles.reasons} accessibilityRole="radiogroup" accessibilityLabel={t('returns.reasonTitle')}>
          {RETURN_REASONS.map((choice) => (
            <Radio
              key={choice.key}
              label={t(`returns.reasons.${choice.key}`)}
              checked={reason === choice.key}
              disabled={locked}
              onPress={() => setReason(choice.key)}
            />
          ))}
        </View>
      </ScrollView>
    );
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={t('returns.title')} titleVariant="headlineSmall" onBack={onBack} />
      <View style={styles.body}>{body()}</View>
      {showForm && order ? (
        <View style={styles.footer}>
          {message ? (
            message.tone === 'error' ? (
              <Text variant="caption" color="danger" accessibilityRole="alert" style={styles.message}>
                {message.text}
              </Text>
            ) : (
              <Text variant="caption" color="textSecondary" accessibilityLiveRegion="polite" style={styles.message}>
                {message.text}
              </Text>
            )
          ) : null}
          <Button
            label={ticked.length > 0 ? t('returns.request', { count: ticked.length }) : t('returns.request')}
            disabled={ticked.length === 0 || reason === null}
            busy={locked}
            onPress={() => void send(order)}
          />
          <Text variant="caption" color="textTertiary" style={styles.footnote}>
            {t('returns.footnote')}
          </Text>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

/** The note under the list for a piece that cannot go back. */
function noteKey(why: Refusal): string {
  return why === 'window_closed' ? 'returns.windowClosed' : 'returns.cannotReturn';
}

/** "Choose what to send back.", with "Returns are open until 21 Nov." once Core gives a date. */
function Intro({ until }: { until: string | null }) {
  const { t } = useTranslation();
  const styles = useStyles();
  if (until === null) {
    return (
      <Text variant="body" color="textSecondary" style={styles.intro}>
        {t('returns.intro')}
      </Text>
    );
  }
  const date = dayLabel(until, new Date(), t('returns.today'));
  const [before = '', after = ''] = t('returns.introUntil', { date: DATE_MARK }).split(DATE_MARK);
  return (
    <Text variant="body" color="textSecondary" style={styles.intro}>
      {before}
      <Text variant="body" color="textSecondary" style={styles.bold}>
        {date}
      </Text>
      {after}
    </Text>
  );
}

function PieceRow({
  item,
  checked,
  refusal,
  locked,
  onToggle,
}: {
  item: Piece;
  checked: boolean;
  refusal: Refusal | null;
  /** A request is on its way: nothing changes until it is answered. */
  locked: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const styles = useStyles();
  const detail = item.size
    ? t('orderDetail.quantity', { size: item.size, quantity: item.quantity })
    : t('orderDetail.quantityNoSize', { quantity: item.quantity });
  const price = formatPaise(item.unitPricePaise * item.quantity);
  return (
    // The whole row is the checkbox, so its touch target is the row and never only the box beside
    // the photo.
    <Pressable
      accessibilityRole="checkbox"
      accessibilityLabel={t('returns.piece', { title: item.title, detail, price })}
      accessibilityHint={refusal === null ? undefined : t(noteKey(refusal), { title: item.title })}
      accessibilityState={{ checked, disabled: refusal !== null || locked }}
      disabled={refusal !== null || locked}
      onPress={onToggle}
      style={[styles.piece, refusal === null ? null : styles.refused]}
      testID={`return-piece-${item.id}`}
    >
      <CheckboxMark checked={checked} />
      {item.imageUrl ? (
        <Image source={{ uri: item.imageUrl }} contentFit="cover" style={styles.photo} />
      ) : (
        <View style={styles.photo} />
      )}
      <View style={styles.pieceText}>
        <Text variant="strong" numberOfLines={1}>
          {item.title}
        </Text>
        <Text variant="caption" color="textTertiary" style={styles.pieceDetail}>
          {detail}
        </Text>
      </View>
      <Text variant="strong" style={styles.piecePrice}>
        {price}
      </Text>
    </Pressable>
  );
}

function Notice({ text, children }: { text: string; children?: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.notice}>
      <Text variant="body" color="textSecondary" style={styles.centered}>
        {text}
      </Text>
      {children}
    </View>
  );
}

// As in S-37, from the top of the safe area: the intro 15/400 at x16 y72, 14 below the header. Piece
// rows 74 apart, each a pressable 74 high around its 60-high photo, the first photo 18 below the
// intro: the box 22 at x16, the photo 44 by 60 with 8 corners at x50, the title 15/600 at x106 12
// below the photo's top and the size and quantity 13/400 2 under it, the price 15/600 ending at
// x374. The line 10 below the last photo. Each refused piece's note 13/400 at x36, with a 14 info
// icon at x16, the first 12 below the line. The reasons' heading 19/700, 26 below the line (11 below
// the last note), then four radio rows: the design's 44 pitch is raised to the 48 touch minimum.
// Pinned below: Request return 54 high, the footnote 13/400 12 under it and 18 above the bottom.
const PIECE_PAD_DP = 7;

const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  body: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  content: { paddingTop: 14, paddingBottom: 16 },
  intro: { marginHorizontal: 16 },
  once: { marginHorizontal: 16, marginTop: 6 },
  bold: { fontFamily: fontFamily.bold },
  pieces: { marginTop: 18 - PIECE_PAD_DP },
  piece: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 60 + 2 * PIECE_PAD_DP,
    paddingVertical: PIECE_PAD_DP,
    paddingHorizontal: 16,
  },
  refused: { opacity: 0.5 },
  photo: { width: 44, height: 60, marginLeft: 12, borderRadius: radii.size, backgroundColor: c.cardPlaceholder },
  pieceText: { flex: 1, minWidth: 0, alignSelf: 'flex-start', marginLeft: 12, paddingTop: 12 },
  pieceDetail: { marginTop: 2 },
  piecePrice: { marginLeft: 12 },
  divider: { marginTop: 10 - PIECE_PAD_DP, marginHorizontal: 16 },
  notes: { marginTop: 12, marginHorizontal: 16, gap: 4 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  noteText: { flex: 1, minWidth: 0 },
  reasonTitle: { marginTop: 26, marginHorizontal: 16, fontFamily: fontFamily.bold },
  reasonTitleAfterNotes: { marginTop: 11 },
  reasons: { marginTop: 5, paddingHorizontal: 16 },
  footer: { paddingTop: 12, paddingHorizontal: 16, paddingBottom: 18 },
  message: { marginBottom: 8, textAlign: 'center' },
  footnote: { marginTop: 12, textAlign: 'center' },
  notice: { flex: 1, justifyContent: 'center', gap: 12, paddingHorizontal: 32 },
  centered: { textAlign: 'center' },
}));
