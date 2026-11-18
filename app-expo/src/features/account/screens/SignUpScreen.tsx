import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function SignUpScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.signUp')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />;
}
