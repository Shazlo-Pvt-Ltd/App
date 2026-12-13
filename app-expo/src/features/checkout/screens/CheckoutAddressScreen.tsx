import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function CheckoutAddressScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.checkoutAddress')} note={t('common.builtIn', { phase: 'P4 (checkout)' })} />;
}
