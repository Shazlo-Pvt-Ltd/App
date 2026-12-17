import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { StyleSheet, Text as NativeText, View } from 'react-native';

import { useTranslation } from '../../../lib/i18n';
import { colors, fontFamily } from '../../../ui';
import { pillLook, type OrderStatus, type PillLook } from '../domain/orderCard';

const ICON_DP = 14;

type IconName = ComponentProps<typeof Ionicons>['name'];

/** The design's pill for each look (screens "Orders" and "OrderDetail"): its icon and colours. */
const PILLS: Record<PillLook, { icon: IconName; background: string; color: string }> = {
  waiting: { icon: 'time-outline', background: colors.surface, color: colors.textPrimary },
  onTheWay: { icon: 'cube-outline', background: colors.brandSoft, color: colors.shippedText },
  delivered: { icon: 'checkmark', background: colors.brandSoft, color: colors.brandDeep },
  returned: { icon: 'return-up-back-outline', background: colors.returnSoft, color: colors.returnText },
  cancelled: { icon: 'close', background: colors.surface, color: colors.textSecondary },
};

/** An order's status, as a pill: 3 10 3 8 padding, 999 corners, 12/600. */
export function StatusPill({ status }: { status: OrderStatus }) {
  const { t } = useTranslation();
  const pill = PILLS[pillLook(status)];
  return (
    <View style={[styles.pill, { backgroundColor: pill.background }]}>
      <Ionicons name={pill.icon} size={ICON_DP} color={pill.color} />
      <NativeText style={[styles.text, { color: pill.color }]}>{t(`orders.status.${status}`)}</NativeText>
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 3,
    paddingLeft: 8,
    paddingRight: 10,
    borderRadius: 999,
  },
  text: { fontFamily: fontFamily.semibold, fontSize: 12 },
});
