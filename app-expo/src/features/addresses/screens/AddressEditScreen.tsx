import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function AddressEditScreen() {
  const { t } = useTranslation();
  return <PendingScreen title={t('screens.addressEdit')} note={t('common.builtIn', { phase: 'P3 (addresses)' })} />;
}
