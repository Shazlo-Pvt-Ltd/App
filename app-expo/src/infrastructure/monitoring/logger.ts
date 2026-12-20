/**
 * Structured logging (architecture section 14). Context is scrubbed before it goes anywhere:
 * no tokens, emails, phones, names or addresses. In development entries go to the console;
 * in release builds they go to the sink Sentry installs (P0), and nothing reaches the console.
 */
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogContext = Readonly<Record<string, unknown>>;
export type LogSink = (level: LogLevel, message: string, context: LogContext) => void;

/**
 * Whole key names whose values are never logged (case-insensitive). Whole names, not
 * substrings, so `operationName` or `idempotencyKey` stay readable while `firstName`,
 * `recipientName`, `pushToken` or `deliveryAddress` are removed.
 */
const SENSITIVE_KEY =
  /^(authorization|cookie|password|secret|.*token|.*email|.*phone|(first|last|full|recipient|customer|user)?name|username|address.*|.*address|line[12]|landmark|pincode|(db|api|secret|private|encryption)key)$/i;
const REDACTED = '[redacted]';
const MAX_DEPTH = 4;
/** A closet invite link's token in any text, a URL included (P4b: invite tokens are never logged). */
const INVITE_PATH = /\/c\/[A-Za-z0-9_-]+/g;

/** Text with any closet invite token blanked: "https://www.shazlo.store/c/[redacted]". */
export function scrubText(text: string): string {
  return text.replace(INVITE_PATH, `/c/${REDACTED}`);
}

export function scrub(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return '[truncated]';
  if (typeof value === 'string') return scrubText(value);
  if (Array.isArray(value)) return value.map((item) => scrub(item, depth + 1));
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([key, item]) => [
        key,
        SENSITIVE_KEY.test(key) ? REDACTED : scrub(item, depth + 1),
      ]),
    );
  }
  return value;
}

const devConsole: LogSink = (level, message, context) => {
  // The one sanctioned console use in the app: development builds only.
  // eslint-disable-next-line no-console
  console[level === 'debug' ? 'log' : level](`[${level}] ${message}`, context);
};

let sink: LogSink | undefined = typeof __DEV__ !== 'undefined' && __DEV__ ? devConsole : undefined;

/** Installed once by bootstrap (Sentry in release builds); tests pass their own. */
export function setLogSink(next: LogSink | undefined): void {
  sink = next;
}

function write(level: LogLevel, message: string, context: LogContext = {}): void {
  sink?.(level, message, scrub(context) as LogContext);
}

export const logger = {
  debug: (message: string, context?: LogContext) => write('debug', message, context),
  info: (message: string, context?: LogContext) => write('info', message, context),
  warn: (message: string, context?: LogContext) => write('warn', message, context),
  error: (message: string, context?: LogContext) => write('error', message, context),
};
