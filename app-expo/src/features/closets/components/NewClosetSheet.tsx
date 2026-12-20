import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text as NativeText, View } from 'react-native';

import type { AppError } from '../../../infrastructure/graphql/errors';
import { useTranslation } from '../../../lib/i18n';
import { Button, colors, fontFamily, Text, TextField } from '../../../ui';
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

/**
 * New closet (design screen "NewCloset"): a sheet over My Closets with the name, the help line,
 * three suggested names (tapping one fills it in), Create closet and Cancel.
 */
export function NewClosetSheet({ visible, onClose, onCreated, onUnsure, takenNames }: NewClosetSheetProps) {
  const { t } = useTranslation();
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
    <Modal visible={visible} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
      <KeyboardAvoidingView style={styles.root} behavior="padding">
        <Pressable
          style={styles.scrim}
          onPress={close}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        />
        <View style={styles.sheet} accessibilityViewIsModal>
          <View style={styles.grabber} />
          <NativeText style={styles.title} accessibilityRole="header">
            {t('closets.sheet.title')}
          </NativeText>
          <TextField
            label={t('closets.sheet.name')}
            value={name}
            onChangeText={setName}
            autoCapitalize="sentences"
            maxLength={CLOSET_NAME_MAX + 20}
            editable={!busy}
            error={fieldError}
            hint={t('closets.sheet.help')}
          />
          <View style={styles.chips}>
            {suggestions.map((suggestion) => (
              <Pressable
                key={suggestion}
                accessibilityRole="button"
                accessibilityLabel={t('closets.sheet.suggest', { name: suggestion })}
                disabled={busy}
                onPress={() => setName(suggestion)}
                style={styles.chip}
              >
                <NativeText style={styles.chipText}>{suggestion}</NativeText>
              </Pressable>
            ))}
          </View>
          {message ? (
            <Text variant="caption" color="danger" accessibilityRole="alert">
              {message}
            </Text>
          ) : null}
          <Button label={t('closets.sheet.create')} busy={busy} disabled={busy} onPress={() => void submit()} />
          <Pressable accessibilityRole="button" onPress={close} disabled={busy} style={styles.cancel}>
            <NativeText style={styles.cancelText}>{t('closets.sheet.cancel')}</NativeText>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// As in the screen: the scrim black at 50%; the sheet with 20 top corners, padded 8 16 24 with
// 16 between rows and a 40 by 4 grabber; chips 40 high in a 1dp grey line; Cancel 14/600.
const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(17, 17, 17, 0.5)' },
  sheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingTop: 8,
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 16,
  },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 999, backgroundColor: colors.sheetHandle },
  title: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 19 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 40,
    paddingHorizontal: 14,
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.borderButton,
  },
  chipText: { color: colors.textPrimary, fontFamily: fontFamily.regular, fontSize: 14 },
  cancel: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  cancelText: { color: colors.textPrimary, fontFamily: fontFamily.semibold, fontSize: 14 },
});
