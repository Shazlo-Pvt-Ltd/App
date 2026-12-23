import { Pressable, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { BottomSheet, Icon, makeStyles, MIN_TOUCH_TARGET_DP, Text, type ColorToken, type IconName } from '../../../ui';
import { canEdit, type ClosetRole } from '../domain/closetDetail';

export interface ClosetOptionsSheetProps {
  visible: boolean;
  onClose: () => void;
  closetName: string;
  /** The person's role in the closet; null if they are not in it. */
  role: ClosetRole | null;
  onRename: () => void;
  onDelete: () => void;
  onLeave: () => void;
}

const ROW_ICON_DP = 22;
/** Cancel's text is 18 high, centred in its 48 touch target. */
const CANCEL_TEXT_DP = 18;
const CANCEL_INSET = (MIN_TOUCH_TARGET_DP - CANCEL_TEXT_DP) / 2;

/**
 * More options on a closet (S-24): a sheet with the closet's name, then Rename closet for the owner
 * and editors (Core lets editors rename), Delete closet for the owner alone, Leave closet for
 * everyone, and Cancel. Picking a row closes the sheet, then runs its action.
 *
 * Not in the design, which does not draw this menu (plan D15). A sheet rather than an alert:
 * Android's alerts hold at most three buttons.
 */
export function ClosetOptionsSheet({
  visible,
  onClose,
  closetName,
  role,
  onRename,
  onDelete,
  onLeave,
}: ClosetOptionsSheetProps) {
  const { t } = useTranslation();
  const styles = useStyles();

  function pick(action: () => void): () => void {
    return () => {
      onClose();
      action();
    };
  }

  const rows: { key: string; icon: IconName; label: string; color: ColorToken; onPress: () => void }[] = [];
  if (canEdit(role)) {
    rows.push({
      key: 'rename',
      icon: 'pencil',
      label: t('closetDetail.rename'),
      color: 'textPrimary',
      onPress: pick(onRename),
    });
  }
  if (role === 'OWNER') {
    rows.push({
      key: 'delete',
      icon: 'trash',
      label: t('closetDetail.deleteCloset'),
      color: 'danger',
      onPress: pick(onDelete),
    });
  }
  rows.push({
    key: 'leave',
    icon: 'signout',
    label: t('closetDetail.leave'),
    color: 'textPrimary',
    onPress: pick(onLeave),
  });

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      accessibilityLabel={t('closetDetail.more')}
      testID="closet-options"
    >
      <View style={styles.content}>
        <Text variant="heading" accessibilityRole="header" numberOfLines={1}>
          {closetName}
        </Text>
        <View style={styles.rows}>
          {rows.map((row, index) => (
            <Pressable
              key={row.key}
              accessibilityRole="button"
              accessibilityLabel={row.label}
              onPress={row.onPress}
              style={({ pressed }) => [
                styles.row,
                index > 0 ? styles.rowDivider : null,
                pressed ? styles.pressed : null,
              ]}
            >
              <Icon name={row.icon} size={ROW_ICON_DP} color={row.color} />
              <Text variant="body" color={row.color} style={styles.rowLabel}>
                {row.label}
              </Text>
            </Pressable>
          ))}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('closetDetail.cancel')}
          onPress={onClose}
          style={styles.cancel}
        >
          <Text variant="buttonSmall">{t('closetDetail.cancel')}</Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

// No design: the shared sheets' insets (16 at the sides, the title 11 under the grabber), Profile's
// rows (56 high, a 22 icon and the label 14 after it, a 1 divider between rows) and New closet's
// Cancel (15/600 in a 48 target, its text 36 above the sheet's bottom).
const useStyles = makeStyles((c) => ({
  content: { paddingTop: 11, paddingHorizontal: 16, paddingBottom: 36 - CANCEL_INSET },
  rows: { marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 56 },
  rowDivider: { minHeight: 57, borderTopWidth: 1, borderTopColor: c.border },
  rowLabel: { flex: 1, marginLeft: 14 },
  pressed: { opacity: 0.6 },
  cancel: {
    minHeight: MIN_TOUCH_TARGET_DP,
    marginTop: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
