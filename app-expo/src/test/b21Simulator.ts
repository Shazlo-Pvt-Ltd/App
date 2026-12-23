/**
 * A pretend Core for checkout tests: B21 (architecture section 11.1, and Core's
 * shazlo/orders/attempts.py) for one customer, behind a fake `fetch`. Tests pass it to the real
 * `createApolloClient`, so requests go through the real links (headers, retries, error decoding)
 * and only the network itself is pretend.
 *
 * Besides playing Core, it misbehaves on command, like a bad network:
 * - `network.down`: every request fails before reaching Core.
 * - `cutOff(op)`: requests of `op` fail before reaching Core; others go through.
 * - `loseAnswers(op)`: Core does the work, then the answer is lost.
 * - `beforeHandling(op, hook)`: runs once just before Core handles `op` (edit the bag elsewhere).
 * - `expireOpen()`: open attempts pass their 30 minutes.
 * It never touches a real Core or database.
 */

export interface SimLine {
  productId: string;
  variantId: string;
  title: string;
  size: string | null;
  unitPricePaise: number;
  quantity: number;
  vendorId: string;
  vendorName: string;
}

type Status = 'OPEN' | 'COMMITTED' | 'REJECTED' | 'CANCELLED' | 'EXPIRED';

interface SimAttempt {
  id: string;
  key: string;
  intent: string;
  status: Status;
  reason: string | null;
  method: string;
  addressId: string;
  /** Core's copy of the address, taken when the attempt was made; a later edit does not change it. */
  deliveryAddress: Record<string, string>;
  lines: SimLine[];
  expired: boolean;
  orderIds: string[];
}

export interface SimOrder {
  id: string;
  number: string;
  attemptId: string;
  vendorId: string;
  vendorName: string;
  totalPaise: number;
  method: string;
}

interface Body {
  operationName: string;
  variables: Record<string, unknown>;
}

/** The snapshot Core takes of each saved address the pretend person has. */
const ADDRESS_BOOK: Record<string, Record<string, string>> = {
  'address-1': {
    __typename: 'CheckoutAddress',
    recipientName: 'Riya Shah',
    phone: '+919876543210',
    line1: '12 Satellite Road',
    line2: '',
    landmark: 'Near Iscon Mall',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pincode: '380015',
  },
  'address-2': {
    __typename: 'CheckoutAddress',
    recipientName: 'Riya at work',
    phone: '+919812345678',
    line1: '5th floor, Titanium City Centre',
    line2: '',
    landmark: '',
    city: 'Ahmedabad',
    state: 'Gujarat',
    pincode: '380054',
  },
};

class CoreRefusal extends Error {
  constructor(
    readonly code: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export function line(id: string, overrides: Partial<SimLine> = {}): SimLine {
  return {
    productId: `p-${id}`,
    variantId: `v-${id}`,
    title: `Piece ${id}`,
    size: 'M',
    unitPricePaise: 99_900,
    quantity: 1,
    vendorId: 'vendor-1',
    vendorName: 'Kalki Studio',
    ...overrides,
  };
}

export function createB21Simulator(initialCart: SimLine[] = [line('a')]) {
  let cart: SimLine[] = initialCart.map((item) => ({ ...item }));
  const attempts = new Map<string, SimAttempt>();
  const orders: SimOrder[] = [];
  /** Every operation that reached the fake network, in order, delivered or not. */
  const calls: string[] = [];
  const lost = new Map<string, number>();
  const hooks = new Map<string, () => void>();
  const network = { down: false };
  const cut = new Set<string>();
  const addresses = new Set(Object.keys(ADDRESS_BOOK));
  /** This person's saved addresses as Core holds them now; `editAddress` changes them. */
  const book = new Map(Object.entries(ADDRESS_BOOK).map(([id, address]) => [id, { ...address }]));
  /** The copy Core puts in an attempt made now. */
  const snapshotOf = (addressId: string) => ({ ...(book.get(addressId) ?? book.get('address-1')!) });
  /** Saved addresses whose pincode Core does not deliver to. */
  const unserved = new Set<string>();
  let ids = 0;
  const nextId = (prefix: string) => `${prefix}-${++ids}`;

  function sameLines(a: SimLine[], b: SimLine[]): boolean {
    const key = (lines: SimLine[]) =>
      JSON.stringify(
        lines
          .map((item) => [item.variantId, item.quantity, item.unitPricePaise])
          .sort((x, y) => String(x[0]).localeCompare(String(y[0]))),
      );
    return key(a) === key(b);
  }

  function attemptJson(attempt: SimAttempt) {
    const vendors = [...new Set(attempt.lines.map((item) => item.vendorId))];
    const groups = vendors.map((vendorId) => {
      const lines = attempt.lines.filter((item) => item.vendorId === vendorId);
      const subtotal = lines.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0);
      return {
        __typename: 'CheckoutGroup',
        vendor: { __typename: 'Vendor', id: vendorId, name: lines[0]!.vendorName },
        subtotalPaise: subtotal,
        deliveryFeePaise: 0,
        totalPaise: subtotal,
      };
    });
    return {
      __typename: 'CheckoutAttempt',
      id: attempt.id,
      status: attempt.status,
      reason: attempt.reason,
      expiresAt: '2026-12-17T10:30:00Z',
      paymentMethod: attempt.method,
      totalPaise: groups.reduce((sum, group) => sum + group.totalPaise, 0),
      lines: attempt.lines.map((item) => ({
        __typename: 'CheckoutLine',
        productId: item.productId,
        variantId: item.variantId,
        title: item.title,
        size: item.size,
        color: null,
        imageUrl: null,
        quantity: item.quantity,
        unitPricePaise: item.unitPricePaise,
        lineTotalPaise: item.unitPricePaise * item.quantity,
      })),
      groups,
      deliveryAddress: attempt.deliveryAddress,
      orders: attempt.orderIds.map((orderId) => {
        const order = orders.find((candidate) => candidate.id === orderId)!;
        return {
          __typename: 'Order',
          id: order.id,
          number: order.number,
          status: 'PLACED',
          paymentMethod: order.method,
          totalPaise: order.totalPaise,
          placedAt: '2026-12-17T10:00:00Z',
          vendor: { __typename: 'Vendor', id: order.vendorId, name: order.vendorName },
        };
      }),
    };
  }

  function owned(id: unknown): SimAttempt {
    const attempt = typeof id === 'string' ? attempts.get(id) : undefined;
    if (!attempt) throw new CoreRefusal('not_found');
    return attempt;
  }

  function close(attempt: SimAttempt, status: Status, reason: string): void {
    attempt.status = status;
    attempt.reason = reason;
  }

  function attemptClosed(attempt: SimAttempt): CoreRefusal {
    // Core's database spelling, as attempt_closed carries it.
    return new CoreRefusal('attempt_closed', {
      attemptId: attempt.id,
      status: attempt.status.toLowerCase(),
      reason: attempt.reason?.toLowerCase() ?? null,
    });
  }

  function expireIfDue(attempt: SimAttempt): void {
    if (attempt.status === 'OPEN' && attempt.expired) close(attempt, 'EXPIRED', 'EXPIRED');
  }

  const handlers: Record<string, (variables: Record<string, unknown>) => unknown> = {
    CheckoutStart(variables) {
      const input = variables.input as { addressId: string; paymentMethod: string };
      const key = String(variables.idempotencyKey);
      const intent = `${input.addressId}|${input.paymentMethod}`;
      const existing = [...attempts.values()].find((attempt) => attempt.key === key);
      if (existing) {
        if (existing.intent !== intent) throw new CoreRefusal('idempotency_conflict', { attemptId: existing.id });
        return { checkoutStart: attemptJson(existing) };
      }
      if (!addresses.has(input.addressId)) throw new CoreRefusal('not_found');
      if (unserved.has(input.addressId)) throw new CoreRefusal('not_serviceable');
      if (cart.length === 0) throw new CoreRefusal('cart_empty');
      for (const attempt of attempts.values()) {
        if (attempt.status === 'OPEN') close(attempt, 'CANCELLED', 'SUPERSEDED');
      }
      const attempt: SimAttempt = {
        id: nextId('attempt'),
        key,
        intent,
        status: 'OPEN',
        reason: null,
        method: input.paymentMethod,
        addressId: input.addressId,
        deliveryAddress: snapshotOf(input.addressId),
        lines: cart.map((item) => ({ ...item })),
        expired: false,
        orderIds: [],
      };
      attempts.set(attempt.id, attempt);
      return { checkoutStart: attemptJson(attempt) };
    },

    CheckoutConfirm(variables) {
      const attempt = owned(variables.attemptId);
      expireIfDue(attempt);
      if (attempt.status === 'OPEN') {
        if (!sameLines(cart, attempt.lines)) {
          close(attempt, 'REJECTED', 'CART_CHANGED');
        } else {
          const vendors = [...new Set(attempt.lines.map((item) => item.vendorId))];
          for (const vendorId of vendors) {
            const lines = attempt.lines.filter((item) => item.vendorId === vendorId);
            const order: SimOrder = {
              id: nextId('order'),
              number: `SHZ-2026-${String(orders.length + 1).padStart(6, '0')}`,
              attemptId: attempt.id,
              vendorId,
              vendorName: lines[0]!.vendorName,
              totalPaise: lines.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0),
              method: attempt.method,
            };
            orders.push(order);
            attempt.orderIds.push(order.id);
          }
          cart = cart.filter((item) => !attempt.lines.some((placed) => placed.variantId === item.variantId));
          attempt.status = 'COMMITTED';
        }
      }
      if (attempt.status === 'COMMITTED') {
        return { checkoutConfirm: { __typename: 'CheckoutConfirmPayload', attempt: attemptJson(attempt) } };
      }
      throw attemptClosed(attempt);
    },

    CheckoutCancel(variables) {
      const attempt = owned(variables.attemptId);
      expireIfDue(attempt);
      if (attempt.status === 'OPEN') close(attempt, 'CANCELLED', 'CANCELLED_BY_CUSTOMER');
      return { checkoutCancel: attemptJson(attempt) };
    },

    CheckoutAttempt(variables) {
      const attempt = typeof variables.id === 'string' ? attempts.get(variables.id) : undefined;
      return { checkoutAttempt: attempt ? attemptJson(attempt) : null };
    },

    CheckoutAttemptByKey(variables) {
      const attempt = [...attempts.values()].find((candidate) => candidate.key === variables.idempotencyKey);
      return { checkoutAttemptByKey: attempt ? attemptJson(attempt) : null };
    },
  };

  const fetchFn = async (_url: unknown, init?: { body?: unknown }): Promise<Response> => {
    const { operationName, variables } = JSON.parse(String(init?.body)) as Body;
    calls.push(operationName);
    if (network.down || cut.has(operationName)) throw new TypeError('Network request failed');
    const hook = hooks.get(operationName);
    if (hook) {
      hooks.delete(operationName);
      hook();
    }
    const handler = handlers[operationName];
    if (!handler) throw new Error(`pretend Core: no handler for ${operationName}`);
    let body: unknown;
    try {
      body = { data: handler(variables ?? {}) };
    } catch (error) {
      if (!(error instanceof CoreRefusal)) throw error;
      body = {
        data: null,
        errors: [
          { message: error.code, extensions: { code: error.code, extra: { code: error.code, ...error.extra } } },
        ],
      };
    }
    const toLose = lost.get(operationName) ?? 0;
    if (toLose > 0) {
      lost.set(operationName, toLose - 1);
      // Core did the work; the answer never arrives.
      throw new TypeError('Network request failed');
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  return {
    fetch: fetchFn as unknown as typeof fetch,
    network,
    calls,
    orders,
    get cart() {
      return cart;
    },
    set cart(next: SimLine[]) {
      cart = next;
    },
    statusOf: (attemptId: string) => attempts.get(attemptId)?.status ?? null,
    attemptIds: () => [...attempts.keys()],
    /** Core does the work for the next `count` requests of `op`, and their answers are lost. */
    loseAnswers(op: string, count = Number.POSITIVE_INFINITY) {
      lost.set(op, count);
    },
    answerAgain(op: string) {
      lost.delete(op);
    },
    /** Core stops, or starts again, delivering to this address's pincode (an edited address, say). */
    unserve(addressId: string) {
      unserved.add(addressId);
    },
    serve(addressId: string) {
      unserved.delete(addressId);
    },
    /**
     * The person edits a saved address on Core (addressSave). Attempts made from now on carry the
     * new copy; each attempt made before keeps the copy it was made with. A blank field is ''.
     */
    editAddress(addressId: string, fields: Record<string, string | null>) {
      const address = book.get(addressId);
      if (!address) throw new Error(`No saved address ${addressId}`);
      for (const [field, value] of Object.entries(fields)) address[field] = value ?? '';
    },
    cutOff(op: string) {
      cut.add(op);
    },
    reconnect(op: string) {
      cut.delete(op);
    },
    beforeHandling(op: string, hook: () => void) {
      hooks.set(op, hook);
    },
    expireOpen() {
      attempts.forEach((attempt) => {
        attempt.expired = true;
      });
    },
    /** An attempt made earlier with `key` (another review, before the app was reinstalled, say). */
    seedAttempt(key: string, intent: string, status: Status = 'OPEN') {
      const attempt: SimAttempt = {
        id: nextId('attempt'),
        key,
        intent,
        status,
        reason: null,
        method: 'COD',
        addressId: 'address-1',
        deliveryAddress: snapshotOf('address-1'),
        lines: cart.map((item) => ({ ...item })),
        expired: false,
        orderIds: [],
      };
      if (status === 'COMMITTED') {
        const order: SimOrder = {
          id: nextId('order'),
          number: `SHZ-2026-${String(orders.length + 1).padStart(6, '0')}`,
          attemptId: attempt.id,
          vendorId: 'vendor-1',
          vendorName: 'Kalki Studio',
          totalPaise: attempt.lines.reduce((sum, item) => sum + item.unitPricePaise * item.quantity, 0),
          method: attempt.method,
        };
        orders.push(order);
        attempt.orderIds.push(order.id);
      }
      attempts.set(attempt.id, attempt);
      return attempt.id;
    },
  };
}

export type B21Simulator = ReturnType<typeof createB21Simulator>;
