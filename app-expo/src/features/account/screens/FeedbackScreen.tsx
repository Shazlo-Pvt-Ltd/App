import { useRef, useState } from 'react';
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  View,
  type ScrollViewInstance,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { env } from '../../../lib/env';
import { useTranslation } from '../../../lib/i18n';
import {
  Button,
  Chip,
  fontFamily,
  Icon,
  makeStyles,
  radii,
  ScreenHeader,
  StarRating,
  Text,
  typography,
  useColors,
  useScheme,
} from '../../../ui';
import {
  canSend,
  EMPTY_FEEDBACK,
  FEEDBACK_TOPICS,
  feedbackMailBody,
  MESSAGE_MAX,
  type FeedbackDraft,
  type FeedbackTopic,
} from '../domain/feedback';
import { CONTACT_EMAIL, contactMailUrl, openMail } from '../externalLinks';

export interface FeedbackScreenProps {
  onBack: () => void;
  /** The mail app took the feedback. The route goes back to where the person came from. */
  onSent: () => void;
}

const MESSAGE_BOX_DP = 138;
/** The box's text sits 14 in from its outer edge, so the padding gives the 1 border back. */
const MESSAGE_INSET_DP = 14 - 1;
const NOTICE_ICON_DP = 15;

/**
 * The design screen "Give your feedback" (S-41): a star rating, an optional topic and a message.
 * Send works once there is a rating or a message (decision D11). Until Core has feedbackSubmit
 * (core-asks P1 #5), Send opens the mail app with the feedback written out, addressed to the support
 * address. A phone with no mail app keeps the screen and says where to write instead, under the box:
 * the keyboard goes away and the notice scrolls into view.
 *
 * What the person writes is personal data: nothing here logs it or adds it to a breadcrumb.
 */
export function FeedbackScreen({ onBack, onSent }: FeedbackScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const c = useColors();
  const dark = useScheme() === 'dark';
  const [draft, setDraft] = useState<FeedbackDraft>(EMPTY_FEEDBACK);
  const [sending, setSending] = useState(false);
  const [noMailApp, setNoMailApp] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  // Set when the notice is shown; its first layout then scrolls it into view.
  const revealNotice = useRef(false);

  function pickTopic(topic: FeedbackTopic): void {
    // One topic at most; tapping the picked one clears it.
    setDraft((current) => ({ ...current, topic: current.topic === topic ? null : topic }));
  }

  async function send(): Promise<void> {
    if (!canSend(draft) || sending) return;
    setNoMailApp(false);
    setSending(true);
    const body = feedbackMailBody(draft, {
      rating: (stars) => t('feedback.mailRating', { count: stars }),
      topic: (topic) => t('feedback.mailTopic', { topic: t(`feedback.topics.${topic}`) }),
      version: t('feedback.mailVersion', { version: env().appVersion, platform: Platform.OS }),
    });
    if (await openMail(contactMailUrl({ subject: t('feedback.subject'), body }))) {
      // Still busy: the route leaves, so a second tap cannot open a second mail.
      onSent();
      return;
    }
    setSending(false);
    // The notice goes under the box, which the keyboard pushes to the bottom of the screen: put the
    // keyboard away and bring the notice into view, or Send looks as if it did nothing.
    Keyboard.dismiss();
    revealNotice.current = true;
    setNoMailApp(true);
  }

  function noticeLaidOut(): void {
    // Only when it appears; a later layout (the phone turned, say) leaves the scroll where it is.
    if (!revealNotice.current) return;
    revealNotice.current = false;
    scrollRef.current?.scrollToEnd({ animated: true });
  }

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right', 'bottom']}>
      <ScreenHeader title={t('feedback.title')} onBack={onBack} titleVariant="pageTitle" />
      <KeyboardAvoidingView style={styles.fill} behavior="padding">
        <ScrollView
          ref={scrollRef}
          style={styles.fill}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text variant="body" color="textSecondary" style={styles.intro}>
            {t('feedback.intro')}
          </Text>

          <Text variant="label" style={[styles.label, styles.ratingLabel]}>
            {t('feedback.ratingLabel')}
          </Text>
          <StarRating
            value={draft.rating}
            onChange={(rating) => setDraft((current) => ({ ...current, rating }))}
            accessibilityLabel={t('feedback.ratingLabel')}
            starLabel={(stars) => t('feedback.star', { count: stars })}
            style={styles.stars}
          />

          <Text variant="label" style={[styles.label, styles.topicLabel]}>
            {t('feedback.topicLabel')}
          </Text>
          <View accessibilityRole="radiogroup" style={styles.chips}>
            {FEEDBACK_TOPICS.map((topic) => (
              <Chip
                key={topic}
                label={t(`feedback.topics.${topic}`)}
                kind={draft.topic === topic ? 'solid' : 'default'}
                role="radio"
                onPress={() => pickTopic(topic)}
              />
            ))}
          </View>

          <Text variant="label" style={[styles.label, styles.messageLabel]}>
            {t('feedback.messageLabel')}
          </Text>
          <TextInput
            value={draft.message}
            onChangeText={(message) => setDraft((current) => ({ ...current, message }))}
            accessibilityLabel={t('feedback.messageLabel')}
            placeholder={t('feedback.placeholder')}
            placeholderTextColor={c.placeholder}
            // Android's own cursor and handles stay as they are in light; dark gives them paper and amber.
            cursorColor={dark ? c.textPrimary : undefined}
            selectionHandleColor={dark ? c.brand : undefined}
            multiline
            maxLength={MESSAGE_MAX}
            autoCapitalize="sentences"
            style={styles.message}
          />
          {/* The live region is always there, so TalkBack reads the notice when it appears in it. */}
          <View accessibilityLiveRegion="polite" testID="feedback-notice">
            {noMailApp ? (
              <View style={styles.notice} onLayout={noticeLaidOut}>
                <Icon name="warn" size={NOTICE_ICON_DP} color="dangerStrong" />
                {/* Selectable, so the address can be copied into a mail written elsewhere. */}
                <Text variant="bodySmall" color="danger" accessibilityRole="alert" selectable style={styles.noticeText}>
                  {t('feedback.noMailApp', { email: CONTACT_EMAIL })}
                </Text>
              </View>
            ) : null}
          </View>
        </ScrollView>

        <View style={styles.footer}>
          <Button label={t('feedback.send')} busy={sending} disabled={!canSend(draft)} onPress={() => void send()} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// Positions as in S-41 from the top of the safe area. The header ends at 58, the intro starts at 74,
// the rating label at 138, the stars' 46 boxes at 166 (each star 10 in, at 176), the topic label at
// 232, the chips at 258 and 306, the message label at 368 and the box at 392. Send sits 28 above the
// bottom edge.
const useStyles = makeStyles((c) => ({
  root: { flex: 1, backgroundColor: c.background },
  fill: { flex: 1 },
  content: { flexGrow: 1, paddingTop: 16, paddingHorizontal: 20, paddingBottom: 16 },
  // 15 on a 1.45 line.
  intro: { lineHeight: 21.75 },
  label: { fontFamily: fontFamily.bold },
  ratingLabel: { marginTop: 20 },
  stars: { marginTop: 11 },
  topicLabel: { marginTop: 20 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 6, rowGap: 8, marginTop: 9 },
  messageLabel: { marginTop: 22 },
  message: {
    marginTop: 7,
    height: MESSAGE_BOX_DP,
    padding: MESSAGE_INSET_DP,
    borderWidth: 1,
    borderColor: c.borderControl,
    borderRadius: radii.field,
    backgroundColor: c.card,
    fontFamily: typography.body.fontFamily,
    fontSize: typography.body.fontSize,
    color: c.textPrimary,
    textAlignVertical: 'top',
  },
  notice: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  noticeText: { flexShrink: 1 },
  footer: { paddingTop: 12, paddingHorizontal: 20, paddingBottom: 28 },
}));
