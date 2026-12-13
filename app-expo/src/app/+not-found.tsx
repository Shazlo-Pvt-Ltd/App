import { useTranslation } from '../lib/i18n';
import { PendingScreen } from '../ui';

/** Unknown routes (for example an old link) land here instead of a crash. */
export default function NotFound() {
  const { t } = useTranslation();
  return <PendingScreen title={t('notFound.title')} note={t('notFound.body')} />;
}
