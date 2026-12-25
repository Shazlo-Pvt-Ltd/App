/**
 * `fetch` over Node's http for the suite: https://core.e2e is the Core under test. The headers a
 * proxy adds in production (it ends TLS and says who called) are added here.
 */
import { request as httpRequest } from 'http';

export interface Sent {
  operation: string;
  status: number;
  codes: string[];
  message: string;
}

/** Every GraphQL request the app made and how Core answered, for the checks and for reading failures. */
export const sent: Sent[] = [];
/** Ids of the orders checkout made, for the vendor desk to move along. */
export const orders: string[] = [];

function note(body: string | undefined, status: number, answer: string): void {
  let operation = '?';
  try {
    operation = (JSON.parse(body ?? '{}') as { operationName?: string }).operationName ?? '?';
  } catch {
    // Not JSON: not a GraphQL request.
  }
  let errors: { message: string; extensions?: { code?: string; extra?: { reason?: string } } }[] = [];
  try {
    errors = (JSON.parse(answer) as { errors?: typeof errors }).errors ?? [];
  } catch {
    // Not JSON: the status says what happened.
  }
  if (operation === 'CheckoutConfirm') {
    for (const id of answer.matchAll(/"__typename":"Order","id":"([0-9a-f-]{36})"/g)) orders.push(id[1]!);
  }

  sent.push({
    operation,
    status,
    codes: errors.map((error) => error.extensions?.extra?.reason ?? error.extensions?.code ?? '?'),
    message: errors.map((error) => error.message).join('; '),
  });
}

export const fetchOverHttp = ((input: unknown, init: RequestInit = {}) => {
  const asked = String(input);
  const toCore = asked.startsWith('https://core.e2e');
  const url = new URL(toCore ? asked.replace('https://core.e2e', process.env.E2E_CORE_URL ?? '') : asked);
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => {
    headers[key] = value;
  });
  if (toCore) {
    headers['x-forwarded-proto'] = 'https';
    headers['cf-connecting-ip'] = '198.51.100.20';
  }
  const body = typeof init.body === 'string' ? init.body : undefined;
  return new Promise<Response>((resolve, reject) => {
    const request = httpRequest(url, { method: init.method ?? 'GET', headers, agent: false }, (answer) => {
      const chunks: Buffer[] = [];
      answer.on('data', (chunk: Buffer) => chunks.push(chunk));
      answer.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const status = answer.statusCode ?? 0;
        if (toCore) note(body, status, text);
        const received = Object.entries(answer.headers).map(([key, value]) => [key, String(value)]);
        resolve({
          ok: status >= 200 && status < 300,
          status,
          headers: new Headers(received as [string, string][]),
          text: async () => text,
          json: async () => JSON.parse(text),
        } as Response);
      });
    });
    request.on('error', reject);
    init.signal?.addEventListener('abort', () => {
      request.destroy();
      reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
    });
    request.end(body);
  });
}) as typeof fetch;

/** Asks the vendor desk (shazlo-server/e2e/app.py) to act as the vendor portal or service. */
export async function vendor<T>(path: '/shop' | '/deliver', body: unknown): Promise<T> {
  const answer = await fetchOverHttp(`${process.env.E2E_VENDOR_URL}${path}`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
  const value = (await answer.json()) as T;
  if (!answer.ok) throw new Error(`The vendor desk refused ${path}: ${JSON.stringify(value)}`);
  return value;
}
