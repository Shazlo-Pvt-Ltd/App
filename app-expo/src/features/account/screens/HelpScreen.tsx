import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function HelpScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.help')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />;
}
