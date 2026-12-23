/**
 * Crash reporting (architecture sections 14 and 15). Off unless the build has a DSN.
 *
 * Every event and breadcrumb passes through `scrub` first, the same rules as the logger, so
 * no token, email, phone, name or address leaves the device. Request bodies (GraphQL
 * variables) are dropped entirely: they can hold any of those.
 */
import * as Sentry from '@sentry/react-native';

import { scrub, scrubText, setLogSink, type LogLevel } from './logger';

export interface MonitoringConfig {
  dsn: string | null;
  /** The build variant: development, preview or production. */
  environment: string;
  /** e.g. `4.0.0`; Sentry's release health groups sessions by it. */
  release: string;
}

type SentryEvent = Parameters<NonNullable<Sentry.ReactNativeOptions['beforeSend']>>[0];
type SentryBreadcrumb = Parameters<NonNullable<Sentry.ReactNativeOptions['beforeBreadcrumb']>>[0];

/** Removes personal data from an event before it is sent. Exported for tests. */
export function scrubEvent(event: SentryEvent): SentryEvent {
  const request = event.request
    ? { ...event.request, data: undefined, cookies: undefined, headers: undefined }
    : undefined;
  return {
    ...event,
    request,
    // A hashed uid is set deliberately elsewhere; anything else about the person is removed.
    user: event.user?.id ? { id: event.user.id } : undefined,
    extra: event.extra ? (scrub(event.extra) as SentryEvent['extra']) : undefined,
    contexts: event.contexts ? (scrub(event.contexts) as SentryEvent['contexts']) : undefined,
    breadcrumbs: event.breadcrumbs?.map(scrubBreadcrumb),
  };
}

export function scrubBreadcrumb(breadcrumb: SentryBreadcrumb): SentryBreadcrumb {
  // A navigation breadcrumb's message can hold an invite link's path: its token is blanked.
  const message = breadcrumb.message === undefined ? undefined : scrubText(breadcrumb.message);
  if (!breadcrumb.data && message === breadcrumb.message) return breadcrumb;
  return {
    ...breadcrumb,
    ...(message !== undefined ? { message } : {}),
    ...(breadcrumb.data ? { data: scrub(breadcrumb.data) as SentryBreadcrumb['data'] } : {}),
  };
}

const BREADCRUMB_LEVEL: Record<LogLevel, Sentry.SeverityLevel> = {
  debug: 'debug',
  info: 'info',
  warn: 'warning',
  error: 'error',
};

/** Starts Sentry when the build has a DSN. Returns whether reporting is on. */
export function initMonitoring(config: MonitoringConfig): boolean {
  if (!config.dsn) return false;
  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    sendDefaultPii: false,
    attachScreenshot: false,
    attachViewHierarchy: false,
    reportAccessibilityIdentifier: false,
    // Crash-free sessions are the release gate (section 16).
    enableAutoSessionTracking: true,
    beforeSend: (event) => scrubEvent(event),
    beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
  });
  // Warnings and errors become events; everything becomes a breadcrumb for context.
  setLogSink((level, message, context) => {
    Sentry.addBreadcrumb({ level: BREADCRUMB_LEVEL[level], message, data: { ...context } });
    if (level === 'warn' || level === 'error') {
      Sentry.captureMessage(message, { level: BREADCRUMB_LEVEL[level], extra: { ...context } });
    }
  });
  return true;
}
