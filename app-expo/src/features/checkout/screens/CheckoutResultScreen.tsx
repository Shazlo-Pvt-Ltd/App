import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function CheckoutResultScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.checkoutResult')} note={t('common.builtIn', { phase: 'P4 (checkout)' })} />;
}
