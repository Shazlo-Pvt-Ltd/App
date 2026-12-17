/**
 * How an order reads on its card in Your orders (design screen "Orders"). Pure.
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
