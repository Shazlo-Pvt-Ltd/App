import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function OrderDetailScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.orderDetail')} note={t('common.builtIn', { phase: 'P4 (orders)' })} />;
}
