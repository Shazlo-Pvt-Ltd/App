import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function WelcomeScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.welcome')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />;
}
