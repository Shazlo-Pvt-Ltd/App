import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function ProductDetailScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.product')} note={t('common.builtIn', { phase: 'P2 (product details)' })} />;
}
