import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function AboutScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.about')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />;
}
