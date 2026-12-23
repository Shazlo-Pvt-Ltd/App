import { useState } from 'react';
import { Pressable, Text as NativeText, View } from 'react-native';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { BottomSheet, Button, Chip, fontFamily, makeStyles, MIN_TOUCH_TARGET_DP, Text, TextField } from '../../../ui';
import { CLOSET_NAME_MAX, CLOSETS_MAX, useClosetCreate } from '../api/closets';
import { nameProblem, sameNameAs } from '../domain/closetCard';

export interface NewClosetSheetProps {
  visible: boolean;
  onClose: () => void;
  /** Made: the new closet's id. */
  onCreated: (closetId: string) => void;
  /** A create whose answer was lost: the list is asked for again, it may be there. */
  onUnsure: () => void;
  /** The names of the person's closets: a new one may not repeat them. */
  takenNames: readonly string[];
}

/** Cancel's text is 18 high, centred in its 48 touch target. */
const CANCEL_TEXT_DP = 18;
const CANCEL_INSET = (MIN_TOUCH_TARGET_DP - CANCEL_TEXT_DP) / 2;

/**
 * New closet (S-23): a sheet over My Closets, and over Save to closet, with the name, the help
 * line, three suggested names (tapping one fills it in), Create closet and Cancel.
 *
 * Not in the design: the messages for a name that is missing, too long or already used, and for
 * Core's refusals. They come from the app.
 */
export function NewClosetSheet({ visible, onClose, onCreated, onUnsure, takenNames }: NewClosetSheetProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const create = useClosetCreate();
  const [name, setName] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const suggestions = t('closets.sheet.suggestions', { returnObjects: true }) as unknown as string[];

  const problem = checked ? nameProblem(name, CLOSET_NAME_MAX, takenNames) : null;
  const fieldError =
    problem === 'empty'
      ? t('closets.sheet.empty')
      : problem === 'tooLong'
        ? t('closets.sheet.tooLong', { max: CLOSET_NAME_MAX })
        : problem === 'taken'
          ? t('closets.sheet.taken', { name: sameNameAs(name, takenNames) })
          : undefined;

  function close(): void {
    if (busy) return;
    setName('');
    setChecked(false);
    setMessage(null);
    onClose();
  }

  async function submit(): Promise<void> {
    setChecked(true);
    setMessage(null);
    if (nameProblem(name, CLOSET_NAME_MAX, takenNames)) return;
    setBusy(true);
    try {
      const id = await create(name.trim());
      setBusy(false);
      setName('');
      setChecked(false);
      onCreated(id);
    } catch (raw) {
      setBusy(false);
      const error = raw as AppError;
      if (error.kind === 'core' && error.code === 'closet_limit') {
        setMessage(t('closets.limit', { max: CLOSETS_MAX }));
      } else if (error.kind === 'core') {
        setMessage(t('closets.sheet.failed'));
      } else {
        // Never resent: it may have been made. The list is asked for again to show it if so.
        setMessage(t('closets.sheet.lost'));
        onUnsure();
      }
    }
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      dismissable={!busy}
      accessibilityLabel={t('closets.sheet.title')}
      testID="new-closet-sheet"
    >
      <View style={styles.content}>
        <NativeText style={styles.title} accessibilityRole="header">
          {t('closets.sheet.title')}
        </NativeText>
        <View style={styles.field}>
          <TextField
            label={t('closets.sheet.name')}
            value={name}
            onChangeText={setName}
            autoCapitalize="sentences"
            maxLength={CLOSET_NAME_MAX + 20}
            editable={!busy}
            error={fieldError}
          />
        </View>
        {/* The field's own hint is smaller than the design's help line, so the sheet draws it. */}
        {fieldError ? null : (
          <Text variant="bodySmall" color="textTertiary" style={styles.help}>
            {t('closets.sheet.help')}
          </Text>
        )}
        <View style={styles.chips}>
          {suggestions.map((suggestion) => (
            <Chip
              key={suggestion}
              label={suggestion}
              accessibilityLabel={t('closets.sheet.suggest', { name: suggestion })}
              disabled={busy}
              onPress={() => setName(suggestion)}
            />
          ))}
        </View>
        {message ? (
          <Text variant="caption" color="danger" accessibilityRole="alert" style={styles.message}>
            {message}
          </Text>
        ) : null}
        <Button
          label={t('closets.sheet.create')}
          size="medium"
          busy={busy}
          disabled={busy}
          onPress={() => void submit()}
          style={styles.create}
        />
        <Pressable accessibilityRole="button" onPress={close} disabled={busy} style={styles.cancel}>
          <Text variant="buttonSmall">{t('closets.sheet.cancel')}</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

// As in S-23, under the shared sheet's grabber: the title 20/700 15 below it; the name field 13
// below the title; the help line 14/400 9 below the field; the chips 11 below that, 6 apart (the
// design draws 3); Create closet 52 high, 19 below; Cancel 15/600 with its text 31 below the
// button and 36 above the sheet's bottom.
const useStyles = makeStyles((c) => ({
  content: { paddingTop: 15, paddingHorizontal: 16, paddingBottom: 36 - CANCEL_INSET },
  title: { color: c.textPrimary, fontFamily: fontFamily.bold, fontSize: 20, lineHeight: 24 },
  field: { marginTop: 13 },
  help: { marginTop: 9, lineHeight: 17 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 11 },
  message: { marginTop: 11 },
  create: { marginTop: 19 },
  cancel: {
    minHeight: MIN_TOUCH_TARGET_DP,
    marginTop: 31 - CANCEL_INSET,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
