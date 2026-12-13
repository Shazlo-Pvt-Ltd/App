import {
  acceptsActions,
  accountAccess,
  flushesSwipesBeforeLeaving,
  INITIAL_STATE,
  transition,
  type LeaveReason,
  type SessionEvent,
  type SessionState,
} from '../domain/session';

const guest: SessionState = { status: 'guest', uid: 'u1' };
const upgrading: SessionState = { status: 'upgrading', uid: 'u1' };
const customer: SessionState = { status: 'customer', uid: 'u1' };

describe('starting up', () => {
  it('starts as initializing', () => {
    expect(INITIAL_STATE).toEqual({ status: 'initializing' });
  });

  it.each([
    ['GUEST' as const, { status: 'guest', uid: 'u1' }],
    ['CUSTOMER' as const, { status: 'customer', uid: 'u1' }],
  ])("becomes %s from Core's role", (role, expected) => {
    expect(transition(INITIAL_STATE, { type: 'booted', uid: 'u1', role })).toEqual({
      outcome: 'moved',
      state: expected,
    });
  });

  it('becomes unauthenticated when there is no Firebase user', () => {
    expect(transition(INITIAL_STATE, { type: 'no_firebase_user' }).state).toEqual({ status: 'unauthenticated' });
  });

  it('keeps why it could not start', () => {
    expect(transition(INITIAL_STATE, { type: 'boot_failed', failure: 'offline' }).state).toEqual({
      status: 'error',
      failure: 'offline',
    });
  });

  it.each([
    ['unauthenticated', { status: 'unauthenticated' } as SessionState],
    ['error', { status: 'error', failure: 'service_unavailable' } as SessionState],
  ])('starts over from %s', (_name, state) => {
    expect(transition(state, { type: 'restart' })).toEqual({ outcome: 'moved', state: INITIAL_STATE });
  });
});

describe('upgrading a guest', () => {
  it('keeps the same uid through the upgrade, so swipes and the database carry over', () => {
    const started = transition(guest, { type: 'upgrade_started' }).state;
    expect(started).toEqual(upgrading);
    expect(transition(started, { type: 'upgrade_succeeded' }).state).toEqual(customer);
  });

  it('goes back to guest when the person gives up', () => {
    expect(transition(upgrading, { type: 'upgrade_abandoned' }).state).toEqual(guest);
  });

  it('cannot reach customer without going through upgrading', () => {
    expect(transition(guest, { type: 'upgrade_succeeded' })).toEqual({ outcome: 'refused', state: guest });
  });

  it('cannot fall back from customer to guest', () => {
    expect(transition(customer, { type: 'upgrade_abandoned' })).toEqual({ outcome: 'refused', state: customer });
    expect(transition(customer, { type: 'upgrade_started' })).toEqual({ outcome: 'refused', state: customer });
  });
});

describe('leaving an identity', () => {
  it.each([
    ['guest', guest],
    ['upgrading', upgrading],
    ['customer', customer],
  ])('goes from %s to leaving and keeps the uid and the reason', (_name, state) => {
    expect(transition(state, { type: 'leave_requested', reason: 'sign_out' })).toEqual({
      outcome: 'moved',
      state: { status: 'leaving', uid: 'u1', reason: 'sign_out' },
    });
  });

  it.each<LeaveReason>(['sign_out', 'deletion', 'revoked', 'account_deleted'])(
    'ends signed out after %s, then a fresh guest signs in',
    (reason) => {
      const result = transition({ status: 'leaving', uid: 'u1', reason }, { type: 'leave_finished' });
      expect(result.state).toEqual({ status: 'unauthenticated' });
    },
  );

  it('signs the new account in straight away after an account switch', () => {
    const result = transition({ status: 'leaving', uid: 'u1', reason: 'account_switch' }, { type: 'leave_finished' });
    expect(result.state).toEqual({ status: 'initializing' });
  });

  it('keeps the first reason when several requests are refused at once', () => {
    const leaving: SessionState = { status: 'leaving', uid: 'u1', reason: 'revoked' };
    expect(transition(leaving, { type: 'leave_requested', reason: 'sign_out' })).toEqual({
      outcome: 'ignored',
      state: leaving,
    });
  });

  it('takes no other event while leaving', () => {
    const leaving: SessionState = { status: 'leaving', uid: 'u1', reason: 'sign_out' };
    const events: SessionEvent[] = [
      { type: 'booted', uid: 'u2', role: 'CUSTOMER' },
      { type: 'upgrade_started' },
      { type: 'restart' },
    ];
    for (const event of events) {
      expect(transition(leaving, event)).toEqual({ outcome: 'refused', state: leaving });
    }
  });

  it.each([
    ['unauthenticated', { status: 'unauthenticated' } as SessionState],
    ['initializing', INITIAL_STATE],
    ['error', { status: 'error', failure: 'offline' } as SessionState],
  ])('has no identity to leave while %s', (_name, state) => {
    expect(transition(state, { type: 'leave_requested', reason: 'sign_out' })).toEqual({
      outcome: 'refused',
      state,
    });
  });
});

describe('what the screens may do', () => {
  it.each([
    [INITIAL_STATE, false],
    [{ status: 'unauthenticated' } as SessionState, false],
    [{ status: 'error', failure: 'offline' } as SessionState, false],
    [guest, true],
    [upgrading, true],
    [customer, true],
    [{ status: 'leaving', uid: 'u1', reason: 'sign_out' } as SessionState, false],
  ])('accepts new actions in %j: %s', (state, expected) => {
    expect(acceptsActions(state)).toBe(expected);
  });

  it.each<[LeaveReason, boolean]>([
    ['sign_out', true],
    ['account_switch', true],
    ['deletion', false],
    ['revoked', false],
    ['account_deleted', false],
  ])('sends the unsent swipes before leaving for %s: %s', (reason, expected) => {
    expect(flushesSwipesBeforeLeaving(reason)).toBe(expected);
  });
});

describe('screens that need an account', () => {
  it.each<[string, SessionState, ReturnType<typeof accountAccess>]>([
    ['customer', customer, 'allowed'],
    ['guest', guest, 'join'],
    ['upgrading', upgrading, 'join'],
    ['unauthenticated', { status: 'unauthenticated' }, 'join'],
    ['error', { status: 'error', failure: 'offline' }, 'join'],
    // Still starting or changing identity: wait rather than flash the gate or someone else's screen.
    ['initializing', INITIAL_STATE, 'waiting'],
    ['leaving', { status: 'leaving', uid: 'u1', reason: 'sign_out' }, 'waiting'],
  ])('%s', (_name, state, expected) => {
    expect(accountAccess(state)).toBe(expected);
  });
});
