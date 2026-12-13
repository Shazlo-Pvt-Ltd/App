import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function LikedScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.liked')} note={t('common.builtIn', { phase: 'P2 (liked products)' })} />;
}
