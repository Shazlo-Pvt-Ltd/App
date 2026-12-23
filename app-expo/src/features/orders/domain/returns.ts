/**
 * Returns (S-36's Return items, S-37 Return items). Pure.
 *
 * Core does not yet say which pieces can go back, until when, or take a reason code (core-asks
 * P1 #3). Until it does, every piece of a delivered order is offered, the reason goes as its English
 * label, and the pieces Core refuses are marked after the request.
 */
import type { OrderStatus } from './orderCard';

/**
 * The four reasons S-37 offers. `key` is the ReturnReason value core-asks P1 #3 asks Core for, so
 * the switch to the enum is mechanical. `value` is the string Core stores today: fixed English, so a
 * translation of the screen never changes what the shop reads.
 */
export const RETURN_REASONS = [
  { key: 'DOES_NOT_FIT', value: 'It does not fit' },
  { key: 'NOT_AS_PICTURED', value: 'Not as pictured' },
  { key: 'DAMAGED', value: 'Damaged or faulty' },
  { key: 'CHANGED_MIND', value: 'Changed my mind' },
] as const;

export type ReturnReasonKey = (typeof RETURN_REASONS)[number]['key'];

/** Why Core refused a piece (return_not_allowed's extra.items). */
export type Refusal = 'not_returnable' | 'window_closed';

/** Only a delivered order can be returned. After a return there is no second one. */
export function canReturn(status: OrderStatus): boolean {
  return status === 'DELIVERED';
}

function isRefusal(value: unknown): value is Refusal {
  return value === 'not_returnable' || value === 'window_closed';
}

/**
 * The pieces a return_not_allowed refused, by order item id, from the error's extra.items. Values
 * the app does not know are left out.
 */
export function refusals(extra: Readonly<Record<string, unknown>>): Record<string, Refusal> {
  const items = extra.items;
  if (items === null || typeof items !== 'object' || Array.isArray(items)) return {};
  const found: Record<string, Refusal> = {};
  for (const [id, why] of Object.entries(items)) {
    if (isRefusal(why)) found[id] = why;
  }
  return found;
}

/**
 * Whether an invalid_transition refusal of a return request says a return is already open. Core puts
 * the order's status in extra.from as its stored value ('return_requested', shazlo/orders/returns.py);
 * the GraphQL spelling is accepted too.
 */
export function returnAlreadyOpen(extra: Readonly<Record<string, unknown>>): boolean {
  const from = extra.from;
  return typeof from === 'string' && from.toLowerCase() === 'return_requested';
}

/** An order item, with the fields core-asks P1 #3 asks Core to add to OrderItem (absent today). */
export interface ReturnablePiece {
  id: string;
  returnable?: boolean | null;
  returnableUntil?: string | null;
}

export type ReturnInfo = { returnable: true; until: string | null } | { returnable: false };

/**
 * Whether a piece can go back and until when, as Core will say it (the value at purchase time and the
 * end of its window). Null while Core does not send the fields, so nothing is shown.
 */
export function returnInfo(item: ReturnablePiece): ReturnInfo | null {
  if (typeof item.returnable !== 'boolean') return null;
  if (!item.returnable) return { returnable: false };
  return { returnable: true, until: typeof item.returnableUntil === 'string' ? item.returnableUntil : null };
}

/**
 * The date S-37's intro promises: the earliest end among the pieces that can go back. The latest
 * would promise too much for a piece with a shorter window. Null when no piece has a date, which is
 * every order today.
 */
export function returnsOpenUntil(items: readonly ReturnablePiece[]): string | null {
  let earliest: { iso: string; ms: number } | null = null;
  for (const item of items) {
    const info = returnInfo(item);
    if (!info?.returnable || info.until === null) continue;
    const ms = Date.parse(info.until);
    if (Number.isNaN(ms)) continue;
    if (earliest === null || ms < earliest.ms) earliest = { iso: info.until, ms };
  }
  return earliest?.iso ?? null;
}

/**
 * Why a piece cannot be ticked on S-37, or null when it can: Core's refusal after a request, or,
 * once Core sends the fields, a piece that is not returnable or whose window has ended.
 */
export function refusalOf(
  item: ReturnablePiece,
  refused: Readonly<Record<string, Refusal>>,
  now: Date,
): Refusal | null {
  if (Object.hasOwn(refused, item.id)) return refused[item.id] ?? null;
  const info = returnInfo(item);
  if (info === null) return null;
  if (!info.returnable) return 'not_returnable';
  if (info.until !== null && Date.parse(info.until) < now.getTime()) return 'window_closed';
  return null;
}
