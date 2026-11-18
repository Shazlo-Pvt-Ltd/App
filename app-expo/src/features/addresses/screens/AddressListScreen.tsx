import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function AddressListScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.addresses')} note={t('common.builtIn', { phase: 'P3 (addresses)' })} />;
}
