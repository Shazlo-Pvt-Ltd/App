import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function StoresScreen() {
  const { t } = useTranslation();
  return (
    <PendingScreen title={t('screens.stores')} note={t('common.builtIn', { phase: 'P5b (filters and stores)' })} />
  );
}
