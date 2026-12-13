import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function OrderListScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.orders')} note={t('common.builtIn', { phase: 'P4 (orders)' })} />;
}
