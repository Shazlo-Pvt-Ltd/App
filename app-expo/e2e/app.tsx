/** Starting the app as a phone does, and waiting for what comes back from Core. */
import { act, renderRouter, screen, waitFor } from 'expo-router/testing-library';
import { readdirSync, statSync } from 'fs';
import { Alert, Share, type AlertButton } from 'react-native';
import { join } from 'path';

import { sent } from './network';

export const APP_DIR = join(__dirname, '..', 'src', 'app');

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? routeFiles(path) : /\.tsx$/.test(name) ? [path] : [];
  });
}

/** Compiling the app on a cold cache takes minutes; it is not part of any step's limit. */
export function compileApp(): void {
  for (const file of routeFiles(APP_DIR)) jest.requireActual(file);
}

/** The buttons of the last system dialog, which no test can otherwise press. */
const dialog: AlertButton[] = [];
export async function answerDialog(text: string | RegExp): Promise<void> {
  const button = dialog.find((b) => (typeof text === 'string' ? b.text === text : text.test(b.text ?? '')));
  if (!button) throw new Error(`No dialog button ${String(text)} among ${dialog.map((b) => b.text).join(', ')}`);
  await act(async () => {
    button.onPress?.();
  });
}

/** What was last handed to the phone's share menu. */
export const shared: string[] = [];

export async function launch(initialUrl = '/') {
  jest.spyOn(Share, 'share').mockImplementation(async (content) => {
    shared.push('url' in content && content.url ? content.url : ((content as { message?: string }).message ?? ''));
    return { action: 'sharedAction', activityType: undefined };
  });
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => {
    dialog.splice(0, dialog.length, ...(buttons ?? []));
  });
  const app = renderRouter(APP_DIR, { initialUrl });
  // The router's helper freezes time; Core answers in real time.
  jest.useRealTimers();
  await app;
  return app;
}

export const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

/** waitFor with room for a network round trip, which says what Core answered when it fails. */
export async function until(check: () => void | Promise<void>, timeout = 15_000): Promise<void> {
  try {
    await waitFor(check, { timeout, interval: 100 });
  } catch (error) {
    const last = sent.slice(-12).map((s) => `${s.operation} ${s.status} ${s.codes.join(',')} ${s.message}`);
    throw new Error(`${(error as Error).message.slice(0, 1500)}\nLast requests:\n${last.join('\n')}`);
  }
}

/** Every text on the screen, in order, for looking around while writing a step. */
export function words(): string {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (typeof node === 'string') {
      found.push(node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const element = node as { props?: Record<string, unknown>; children?: unknown[] } | null;
    if (!element) return;
    const label = element.props?.accessibilityLabel;
    const role = element.props?.accessibilityRole ?? element.props?.role;
    if (typeof label === 'string' && role) found.push(`[${String(role)}: ${label}]`);
    element.children?.forEach(walk);
  };
  walk(screen.toJSON());
  return found.join(' | ');
}
