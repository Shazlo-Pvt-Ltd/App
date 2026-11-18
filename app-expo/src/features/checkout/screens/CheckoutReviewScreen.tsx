import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function CheckoutReviewScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.checkoutReview')} note={t('common.builtIn', { phase: 'P4 (checkout)' })} />;
}
