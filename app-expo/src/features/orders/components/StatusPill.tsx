import { useTranslation } from '../../../lib/i18n';
import { Pill, type IconName, type IoniconName, type PillTone } from '../../../ui';
import { pillLook, type OrderStatus, type PillLook } from '../domain/orderCard';

/** The kit's pill colours for each look (S-35, S-36). Returns have no design and keep the app's rust. */
const TONES: Record<PillLook, PillTone> = {
  waiting: 'neutral',
  onTheWay: 'shipped',
  delivered: 'brand',
  returned: 'return',
  cancelled: 'neutral',
};

/** Each status's icon: a clock while placed, a tick once confirmed or delivered, a box on the way. */
const ICONS: Record<OrderStatus, IconName | IoniconName> = {
  PLACED: 'clock',
  CONFIRMED: 'check',
  SHIPPED: 'box',
  DELIVERED: 'check',
  CANCELLED: 'x',
  RETURN_REQUESTED: 'return-up-back-outline',
  RETURNED: 'return-up-back-outline',
  REFUNDED: 'return-up-back-outline',
};

/** An order's status, as the kit's pill: 22 high, a 13 icon and a 13/600 label. */
export function StatusPill({ status, testID }: { status: OrderStatus; testID?: string }) {
  const { t } = useTranslation();
  return (
    <Pill label={t(`orders.status.${status}`)} tone={TONES[pillLook(status)]} icon={ICONS[status]} testID={testID} />
  );
}
