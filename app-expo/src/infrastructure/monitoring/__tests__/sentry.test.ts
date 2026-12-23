import * as Sentry from '@sentry/react-native';

import { setLogSink } from '../logger';
import { initMonitoring, scrubBreadcrumb, scrubEvent } from '../sentry';

jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  addBreadcrumb: jest.fn(),
  captureMessage: jest.fn(),
}));

afterEach(() => {
  setLogSink(undefined);
  jest.clearAllMocks();
});

describe('initMonitoring', () => {
  it('stays off and sends nothing when the build has no DSN', () => {
    expect(initMonitoring({ dsn: null, environment: 'development', release: '4.0.0' })).toBe(false);
    expect(Sentry.init).not.toHaveBeenCalled();
  });

  it('starts with personal-data capture turned off', () => {
    initMonitoring({ dsn: 'https://key@o1.ingest.sentry.io/1', environment: 'production', release: '4.0.0' });
    expect(Sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        sendDefaultPii: false,
        attachScreenshot: false,
        attachViewHierarchy: false,
        reportAccessibilityIdentifier: false,
        environment: 'production',
        release: '4.0.0',
      }),
    );
  });
});

describe('scrubEvent', () => {
  it('drops request bodies and headers, and keeps only the user id', () => {
    const scrubbed = scrubEvent({
      type: undefined,
      request: {
        url: 'https://api.shazlo.store/graphql',
        data: '{"variables":{"phone":"+91"}}',
        headers: { Authorization: 'Bearer t' },
      },
      user: { id: 'hash-of-uid', email: 'r@x.in', username: 'riya' },
      extra: { orderId: 'o1', recipientName: 'Riya' },
      breadcrumbs: [{ message: 'graphql', data: { operationName: 'Cart', token: 't' } }],
    });
    expect(scrubbed.request).toEqual({
      url: 'https://api.shazlo.store/graphql',
      data: undefined,
      cookies: undefined,
      headers: undefined,
    });
    expect(scrubbed.user).toEqual({ id: 'hash-of-uid' });
    expect(scrubbed.extra).toEqual({ orderId: 'o1', recipientName: '[redacted]' });
    expect(scrubbed.breadcrumbs?.[0]?.data).toEqual({ operationName: 'Cart', token: '[redacted]' });
  });

  it('removes the user entirely when there is no id', () => {
    expect(scrubEvent({ type: undefined, user: { email: 'r@x.in' } }).user).toBeUndefined();
  });
});

describe('scrubBreadcrumb keeps invite tokens out (P4b)', () => {
  it('blanks an invite token in a breadcrumb message', () => {
    expect(scrubBreadcrumb({ message: 'Navigated to /c/tok123', category: 'navigation' })).toEqual({
      message: 'Navigated to /c/[redacted]',
      category: 'navigation',
    });
  });
});

describe('scrubBreadcrumb', () => {
  it('leaves a breadcrumb without data untouched', () => {
    const crumb = { message: 'navigation' };
    expect(scrubBreadcrumb(crumb)).toBe(crumb);
  });
});
