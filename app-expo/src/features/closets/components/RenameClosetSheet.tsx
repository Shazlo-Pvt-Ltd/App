import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { BottomSheet, Button, MIN_TOUCH_TARGET_DP, Text, TextField } from '../../../ui';
import { useClosetRename } from '../api/closetManage';
import { CLOSET_NAME_MAX } from '../api/closets';
import { renameProblem, sameNameAs } from '../domain/closetCard';

export interface RenameClosetSheetProps {
  visible: boolean;
  onClose: () => void;
  closetId: string;
  /** The closet's name now; the field starts with it. */
  currentName: string;
  /** Anyone else is in the closet: the help line says they see the new name. */
  shared: boolean;
  /** The names of the person's other closets: the new name may not repeat them. */
  otherNames: readonly string[];
  /** Renamed. The closet already has its new name in the cache. */
  onRenamed: () => void;
  /** Core no longer shows the person this closet: the sheet is done, and the screen asks again. */
  onGone: () => void;
}

/** Cancel's text is 18 high, centred in its 48 touch target. */
const CANCEL_TEXT_DP = 18;
const CANCEL_INSET = (MIN_TOUCH_TARGET_DP - CANCEL_TEXT_DP) / 2;

/**
 * Rename closet, from a closet's More options: New closet's sheet (S-23) without the suggested
 * names. The field starts with the closet's name; Save stays off until the name changes, where new
 * capitals or spaces inside it count as a change. A name that is missing, too long or one of the
 * person's other closets is refused here, after the first Save, with no request.
 *
 * Not in the design: this sheet. Its look is New closet's.
 */
export function RenameClosetSheet({
  visible,
  onClose,
  closetId,
  currentName,
  shared,
  otherNames,
  onRenamed,
  onGone,
}: RenameClosetSheetProps) {
  const { t } = useTranslation();
  const rename = useClosetRename();
  // Null until the person types: the field shows the closet's name as it is now.
  const [typed, setTyped] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  // Core's refusal of the name itself, shown on the field until the name changes.
  const [refused, setRefused] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const name = typed ?? currentName;
  const problem = renameProblem(name, currentName, otherNames, CLOSET_NAME_MAX);
  const shown = checked ? problem : null;
  const fieldError =
    shown === 'empty'
      ? t('closets.sheet.empty')
      : shown === 'tooLong' || refused
        ? t('closets.sheet.tooLong', { max: CLOSET_NAME_MAX })
        : shown === 'taken'
          ? t('closets.sheet.taken', { name: sameNameAs(name, otherNames) })
          : undefined;

  function reset(): void {
    setTyped(null);
    setChecked(false);
    setRefused(false);
    setMessage(null);
  }

  function close(): void {
    if (busy) return;
    reset();
    onClose();
  }

  function change(text: string): void {
    setTyped(text);
    setRefused(false);
  }

  async function save(): Promise<void> {
    setChecked(true);
    setMessage(null);
    if (problem) return;
    setBusy(true);
    try {
      await rename(closetId, name.trim());
    } catch (raw) {
      setBusy(false);
      const error = raw as AppError;
      if (error.kind === 'network') setMessage(t('closetDetail.renameOffline'));
      else if (error.kind !== 'core') setMessage(t('closetDetail.renameFailed'));
      else if (error.code === 'validation_error') setRefused(true);
      else if (error.code === 'closet_read_only') setMessage(t('closetDetail.readOnly'));
      else if (error.code === 'not_found') {
        reset();
        onGone();
      } else setMessage(t('closetDetail.renameFailed'));
      return;
    }
    setBusy(false);
    reset();
    onRenamed();
  }

  return (
    <BottomSheet
      visible={visible}
      onClose={close}
      dismissable={!busy}
      accessibilityLabel={t('closetDetail.rename')}
      testID="rename-closet-sheet"
    >
      <View style={styles.content}>
        <Text variant="heading" accessibilityRole="header">
          {t('closetDetail.rename')}
        </Text>
        <View style={styles.field}>
          <TextField
            label={t('closetDetail.renameName')}
            value={name}
            onChangeText={change}
            autoCapitalize="sentences"
            autoFocus
            selectTextOnFocus
            maxLength={CLOSET_NAME_MAX + 20}
            editable={!busy}
            error={fieldError}
          />
        </View>
        {/* The field's own hint is smaller than the design's help line, so the sheet draws it. */}
        {fieldError ? null : (
          <Text variant="bodySmall" color="textTertiary" style={styles.help}>
            {t(shared ? 'closetDetail.renameHelpShared' : 'closetDetail.renameHelp')}
          </Text>
        )}
        {message ? (
          <Text variant="caption" color="danger" accessibilityRole="alert" style={styles.message}>
            {message}
          </Text>
        ) : null}
        <Button
          label={t('closetDetail.renameSave')}
          size="medium"
          busy={busy}
          disabled={busy || problem === 'unchanged'}
          onPress={() => void save()}
          style={styles.save}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetDetail.cancel')}
          accessibilityState={{ disabled: busy }}
          onPress={close}
          disabled={busy}
          style={styles.cancel}
        >
          <Text variant="buttonSmall">{t('closetDetail.cancel')}</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

// As New closet (S-23), under the shared sheet's grabber: the title 15 below it; the name field 13
// below the title; the help line 14/400 9 below the field; Save 52 high, 19 below; Cancel 15/600 with
// its text 31 below the button and 36 above the sheet's bottom.
const styles = StyleSheet.create({
  content: { paddingTop: 15, paddingHorizontal: 16, paddingBottom: 36 - CANCEL_INSET },
  field: { marginTop: 13 },
  help: { marginTop: 9, lineHeight: 17 },
  message: { marginTop: 11 },
  save: { marginTop: 19 },
  cancel: {
    minHeight: MIN_TOUCH_TARGET_DP,
    marginTop: 31 - CANCEL_INSET,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
