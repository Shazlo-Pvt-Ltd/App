import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function DeleteAccountScreen() {
  const { t } = useTranslation();
  return (
    <PendingScreen title={t('screens.deleteAccount')} note={t('common.builtIn', { phase: 'P1 (authentication)' })} />
  );
}
