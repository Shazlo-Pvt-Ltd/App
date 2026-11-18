import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function ProfileScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.profile')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />;
}
