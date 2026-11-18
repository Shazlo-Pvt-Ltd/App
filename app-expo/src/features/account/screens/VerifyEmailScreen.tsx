import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function VerifyEmailScreen() {
  const { t } = useTranslation();
  return (
    <PendingScreen title={t('screens.verifyEmail')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />
  );
}
