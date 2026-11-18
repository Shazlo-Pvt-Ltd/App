import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function SignInScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.signIn')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />;
}
