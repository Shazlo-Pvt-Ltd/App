import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function CartScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.cart')} note={t('common.builtIn', { phase: 'P3 (cart)' })} />;
}
