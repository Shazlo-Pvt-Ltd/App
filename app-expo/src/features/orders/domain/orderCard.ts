/**
 * How an order reads in Your orders and Order details (design screens "Orders" and
 * "OrderDetail"). Pure.
 */

export type OrderStatus =
  'PLACED' | 'CONFIRMED' | 'SHIPPED' | 'DELIVERED' | 'CANCELLED' | 'RETURN_REQUESTED' | 'RETURNED' | 'REFUNDED';

/** The pill's look, as the design colours each status. */
export type PillLook = 'waiting' | 'onTheWay' | 'delivered' | 'returned' | 'cancelled';

export function pillLook(status: OrderStatus): PillLook {
  switch (status) {
    case 'SHIPPED':
      return 'onTheWay';
    case 'DELIVERED':
      return 'delivered';
    case 'RETURN_REQUESTED':
    case 'RETURNED':
    case 'REFUNDED':
      return 'returned';
    case 'CANCELLED':
      return 'cancelled';
    default:
      return 'waiting';
  }
}

/** "2 items": pieces, counting each one of a quantity. */
export function pieceCount(items: readonly { quantity: number }[]): number {
  return items.reduce((sum, item) => sum + item.quantity, 0);
}

export interface Step {
  status: OrderStatus;
  at: string;
}

/**
 * The card's third line, as a string key under `orders.line` and the date it shows:
 * "Today · Cash on delivery" while it is on its way or delivered; "12 Nov · Cancelled";
 * "Return requested 3 Nov"; "Returned 4 Nov"; "Returned 4 Nov · Refund sent".
 */
export function cardLine(order: { status: OrderStatus; placedAt: string; history: readonly Step[] }): {
  key: 'paid' | 'cancelled' | 'returnRequested' | 'returned' | 'refunded';
  at: string;
} {
  const when = (status: OrderStatus) => order.history.find((step) => step.status === status)?.at;
  switch (order.status) {
    case 'CANCELLED':
      return { key: 'cancelled', at: order.placedAt };
    case 'RETURN_REQUESTED':
      return { key: 'returnRequested', at: when('RETURN_REQUESTED') ?? order.placedAt };
    case 'RETURNED':
      return { key: 'returned', at: when('RETURNED') ?? order.placedAt };
    case 'REFUNDED':
      return { key: 'refunded', at: when('RETURNED') ?? when('REFUNDED') ?? order.placedAt };
    default:
      return { key: 'paid', at: order.placedAt };
  }
}

/** A customer may cancel while the shop has not sent it (Core's order_cancel). */
export function cancellable(status: OrderStatus): boolean {
  return status === 'PLACED' || status === 'CONFIRMED';
}

/** Paid once it is delivered (and for what came after); a cancelled order is not paid. */
export function payment(status: OrderStatus): 'due' | 'paid' | 'none' {
  if (status === 'CANCELLED') return 'none';
  if (status === 'PLACED' || status === 'CONFIRMED' || status === 'SHIPPED') return 'due';
  return 'paid';
}

const ON_ITS_WAY: readonly OrderStatus[] = ['PLACED', 'CONFIRMED', 'SHIPPED', 'DELIVERED'];

/**
 * The timeline of Order details: while it is on its way, every step to Delivered, the ones done
 * with their dates and the rest still to come; once cancelled or returned, the steps it took.
 */
export function timeline(status: OrderStatus, history: readonly Step[]): { status: OrderStatus; at: string | null }[] {
  if (ON_ITS_WAY.includes(status)) {
    return ON_ITS_WAY.map((step) => ({ status: step, at: history.find((done) => done.status === step)?.at ?? null }));
  }
  return history.map((step) => ({ status: step.status, at: step.at }));
}

/** Where the timeline's navy line ends: the last step done, or -1 when none is. */
export function lastDone(steps: readonly { at: string | null }[]): number {
  return steps.findLastIndex((step) => step.at !== null);
}
