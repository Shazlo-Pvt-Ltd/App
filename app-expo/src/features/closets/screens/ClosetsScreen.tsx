import { useTranslation } from '../../../lib/i18n';
import { PendingScreen } from '../../../ui';

export function ClosetsScreen() {
  const { t } = useTranslation();
  return (
    <PendingScreen title={t('screens.closets')} note={t('common.builtIn', { phase: 'P5a (closets and sharing)' })} />
  );
}
