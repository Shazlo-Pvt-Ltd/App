import { DiagnosticsScreen } from '../features/diagnostics';
import { env } from '../lib/env';
import { useTranslation } from '../lib/i18n';
import { PendingScreen } from '../ui';

/** Not reachable in production builds: there it renders the not-found screen. */
export default function DiagnosticsRoute() {
  const { t } = useTranslation();
  if (env().variant === 'production') {
    return <PendingScreen title={t('notFound.title')} note={t('notFound.body')} />;
  }
  return <DiagnosticsScreen />;
}
