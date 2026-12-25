/**
 * One phone, from first launch to a deleted account, against a real Core (e2e/app.py). Each step
 * checks what the person would see; Core must have refused nothing and the app logged no error.
 */
import { router } from 'expo-router';
import { act, fireEvent, screen, within } from 'expo-router/testing-library';
import { readFileSync } from 'fs';
import { join } from 'path';

import { logger } from '../src/infrastructure/monitoring/logger';
import { answerDialog, compileApp, launch, shared, until } from './app';
import { orders, sent, vendor } from './network';

beforeAll(compileApp, 600_000);

const see = (text: string | RegExp) => until(() => void screen.getAllByText(text));
const seeButton = (name: string | RegExp) => until(() => void screen.getAllByRole('button', { name }));
/** Presses a button once a person could: on screen and not greyed out. */
async function press(name: string | RegExp, which: 'first' | 'last' = 'first'): Promise<void> {
  const enabled = () => {
    const found = screen
      .getAllByRole('button', { name })
      .filter((button) => !(button.props.accessibilityState as { disabled?: boolean } | undefined)?.disabled);
    expect(found.length).toBeGreaterThan(0);
    return found[which === 'first' ? 0 : found.length - 1]!;
  };
  await until(() => void enabled());
  await fireEvent.press(enabled());
}
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
/** To a tab or screen, closing whatever is stacked over the tabs first. */
async function go(to: Parameters<typeof router.navigate>[0]): Promise<void> {
  await act(async () => {
    if (router.canDismiss()) router.dismissAll();
  });
  await act(async () => router.navigate(to));
}

/** Does the step, then waits until Core has answered a request of this name that it caused. */
async function taken(operation: string | RegExp, step: () => Promise<unknown>): Promise<void> {
  const before = sent.length;
  await step();
  const named = (name: string) => (typeof operation === 'string' ? name === operation : operation.test(name));
  await until(() => expect(sent.slice(before).find((s) => named(s.operation))?.status).toBe(200));
}

/** The card on top of the deck in front (a store's deck keeps Discover's mounted behind it). */
const topCard = () => screen.getAllByTestId('deck-top-card').at(-1)!;
const topTitle = () => topCard().props.accessibilityLabel as string;
/** A swipe the way a screen reader does it, which runs the same path as a finger. */
async function swipe(action: 'like' | 'pass' | 'addToBag' | 'save'): Promise<void> {
  await until(() => void topCard());
  const before = topTitle();
  await act(async () => {
    fireEvent(topCard(), 'accessibilityAction', { nativeEvent: { actionName: action } });
  });
  // The next piece comes up, or none does when that was the last.
  if (action === 'like' || action === 'pass') {
    const next = () => screen.queryAllByTestId('deck-top-card').at(-1)?.props.accessibilityLabel as string | undefined;
    await until(() => expect(next()).not.toBe(before));
  }
}
/** Picks a size on the top card, passing over pieces that offer none (some have one size). */
async function pickSize(): Promise<void> {
  for (let card = 0; card < 10; card++) {
    await until(() => void topCard());
    const sizes = within(topCard()).queryAllByRole('button', { name: /^Select / });
    if (sizes.length > 0) {
      await fireEvent.press(sizes[0]!);
      return;
    }
    await swipe('pass');
  }
  throw new Error('No card with a size to pick in ten');
}

async function signUp(name: string, email: string, password: string): Promise<void> {
  await see('Create your account');
  await type('First name', name);
  await fireEvent.press(screen.getByRole('radio', { name: 'Female' }));
  await type('Age', '27');
  await type('Email', email);
  await type('Password', password);
  await fireEvent.press(screen.getByRole('checkbox', { name: /Terms/ }));
  await press('Create account');
  await taken('CompleteSignUp', () => press('I have verified my email'));
}

/**
 * Core refused nothing. `no_account` is the one refusal the app is built to meet: a screen still
 * mounted can ask as a new guest before startSession has answered, and the app then runs it.
 */
function expectNothingRefused(): void {
  expect(sent.filter((s) => s.status !== 200 || s.codes.some((code) => code !== 'no_account'))).toEqual([]);
}

const inviteIn = (link: string) => /\/c\/([\w-]+)/.exec(link)![1]!;

/** The token of the invite the share menu gets next. */
async function shareInvite(): Promise<string> {
  await taken('ClosetInvite', () => press('Share invite link'));
  await until(() => expect(shared.at(-1)).toContain('/c/'));
  return inviteIn(shared.at(-1)!);
}

/** Opens an invite link as a signed-out guest and makes an account from it. */
async function joinByInvite(token: string, name: string, email: string, password: string): Promise<void> {
  await go({ pathname: '/c/[token]', params: { token } });
  await press(/^Join Shazlo/);
  await press('Create account');
  await signUp(name, email, password);
  await taken('ClosetJoin', () => press('Join closet'));
}

async function addAddress(name: string, line: string): Promise<void> {
  await see('New address');
  await type('Full name', name);
  await type('Phone', '9876543210');
  await type('Pincode', '380015');
  await type('Flat, house and street', line);
  await type('City', 'Ahmedabad');
  await type('State', 'Gujarat');
  await taken('AddressCreate', () => press('Save address'));
}

async function signOut(): Promise<void> {
  await go('/profile');
  await press('Sign out');
  await seeButton('Start swiping');
}

async function signIn(email: string, password: string): Promise<void> {
  await press('I have an account');
  await see('Sign in to Shazlo');
  await type('Email', email);
  await type('Password', password);
  await press(/^Sign in$/);
  await until(() => void screen.getAllByTestId('deck-top-card'));
}

async function placeOrder(shop?: string): Promise<void> {
  await see('Review your order');
  if (shop) await see(`${shop} · 1 delivery`);
  await press(/^Place order/);
  await see('Your order is placed!');
}

it('takes a new phone from first launch to a deleted account', async () => {
  const errors = jest.spyOn(logger, 'error');
  const owner = ['asha@example.com', 'correct-horse-9'] as const;
  const friend = ['meera@example.com', 'battery-staple-7'] as const;

  // First launch: the welcome screen, the lesson (skipped), then Core's feed.
  await launch('/');
  await press('Start swiping');
  await press('Skip');
  await until(() => void screen.getAllByTestId('deck-top-card'));

  // A guest likes a piece; it shows under Liked once the swipe has reached Core.
  const liked = topTitle();
  await swipe('like');
  await swipe('pass');
  await go('/liked');
  await seeButton(`Open ${liked} card`);

  // A guest cannot bag: the join sheet, then sign-up, which keeps the like.
  await go('/');
  await pickSize();
  await swipe('addToBag');
  await see('Join Shazlo to shop');
  await press('Create account');
  await signUp('Asha', ...owner);
  await go('/liked');
  await seeButton(`Open ${liked} card`);

  // The bag and a cash-on-delivery order, with a first address.
  await go('/');
  await pickSize();
  const bagged = topTitle();
  await taken('CartAdd', () => swipe('addToBag'));
  await go('/cart');
  await seeButton(`Remove ${bagged} from bag`);
  await press(/^Checkout/);
  await press('Add an address');
  await addAddress('Asha Shah', '12 Ashram Road');
  await placeOrder();

  // Cancelled from order history, after the system dialog.
  await press('View my orders');
  await press(/^Order SHZ-/);
  await press('Cancel order');
  await answerDialog('Cancel order');
  await see('Cancelled, nothing to pay');

  // A down swipe saves into a new closet; its invite link goes to the phone's share menu.
  await go('/');
  await swipe('save');
  await press('New closet');
  await press('Use Vacation');
  await press('Create closet');
  await taken('ClosetAddItem', () => press('Save to 1 closet'));
  await go('/closets');
  await press('Open Vacation');
  await press(/Share this closet/);
  const invite = await shareInvite();

  // A vendor's shop: its own deck, an order from it, delivery by the vendor, then a return.
  // Published only now, so no swipe on Discover can have been over its one piece.
  await vendor('/shop', { brand: 'Indigo Lane' });
  await go('/stores');
  await press(/^Indigo Lane/);
  await until(() => expect(topTitle()).toBe('Block print kurti'));
  await pickSize();
  await taken('CartAdd', () => swipe('addToBag'));
  await go('/cart');
  await press(/^Checkout/);
  await placeOrder('Indigo Lane');
  await vendor('/deliver', { order: orders.at(-1) });
  await press('View my orders');
  await press(/from Indigo Lane/);
  await press('Return items');
  await fireEvent.press(await screen.findByRole('radio', { name: 'It does not fit' }));
  await press(/^Request return/);
  await see('Return requested');

  // An unsettled return: the account cannot be deleted yet.
  await go('/profile');
  await press('Delete my account');
  await press('Delete my account', 'last');
  await see('You have an open order');
  await press('Keep my account');

  // A friend on the same phone: the invite, sign-up, joining the closet.
  await signOut();
  await joinByInvite(invite, 'Meera', ...friend);

  // The owner signs back in and finds the closet shared and the orders still there.
  await signOut();
  await signIn(...owner);
  await go('/closets');
  await see('1 item · Shared');
  await go('/orders');
  await seeButton(/from Indigo Lane, Return requested/);

  // The friend, who has no orders, deletes their account and the phone starts over.
  await signOut();
  await signIn(...friend);
  await go('/profile');
  await press('Delete my account');
  await press('Delete my account', 'last');
  await see('Enter your password');
  await type('Password', friend[1]);
  await taken('AccountDelete', () => press('Delete my account', 'last'));
  await seeButton('Start swiping');

  expectNothingRefused();
  expect(errors.mock.calls).toEqual([]);
}, 600_000);

it('covers the screens around the main path: saved things, filters, addresses, closets', async () => {
  const errors = jest.spyOn(logger, 'error');
  const owner = ['ravi@example.com', 'purple-monkey-3'] as const;
  await launch('/');
  await go('/sign-up');
  await signUp('Ravi', ...owner);

  // A liked piece's own card, then taking the like back.
  await go('/');
  await until(() => void topCard());
  const liked = topTitle();
  await swipe('like');
  await go('/liked');
  await taken('LikedCard', () => press(`Open ${liked} card`));
  await act(async () => router.back());
  await taken('LikeRemove', () => press(`Remove ${liked} from liked`));
  await see('Nothing liked yet!');

  // Filters: what Core offers, and a feed narrowed to a colour.
  await go('/');
  await taken('FeedFilterOptions', () => press('Filters'));
  await fireEvent.press(screen.getByRole('tab', { name: 'Shops' }));
  await see('Indigo Lane');
  await fireEvent.press(screen.getByRole('tab', { name: 'Colour' }));
  await press('Blue');
  await taken('Feed', () => press('Show results'));

  // The bag's own card for a piece.
  await pickSize();
  await taken('CartAdd', () => swipe('addToBag'));
  await go('/cart');
  await taken('CartSetQuantity', () => press(/^One more /));
  await taken('BagCard', () => press(/^Open .* card$/));

  // Addresses: add, edit, delete.
  await go('/addresses');
  await press('Add a new address');
  await addAddress('Ravi Rao', '7 CG Road');
  await press('Edit the address for Ravi Rao');
  await type('Flat, house and street', '9 CG Road');
  await taken('AddressUpdate', () => press('Save address'));
  await see(/9 CG Road/);
  await press('Delete the address for Ravi Rao');
  await taken('AddressDelete', () => answerDialog(/delete|remove/i));

  // A closet: filled from the bag, renamed, emptied into the bag again.
  await go('/closets');
  await press('New closet');
  await press('Use Wedding guest');
  await taken('ClosetCreate', () => press('Create closet'));
  await go('/cart');
  await press(/^Move .* to a closet$/);
  await fireEvent.press(await screen.findByRole('checkbox', { name: 'Save to Wedding guest' }));
  await taken('ClosetAddItem', () => press('Save to 1 closet'));
  await go('/closets');
  await press('Open Wedding guest');
  await press('More options');
  await press('Rename closet');
  await type('Closet name', 'Goa trip');
  await taken('ClosetRename', () => press('Save'));
  await see('Goa trip');
  await fireEvent.press(screen.getByRole('checkbox', { name: /^Select / }));
  // A piece in several sizes asks for one first; a piece in one size goes straight to the bag.
  await taken(/^(CartAdd|ClosetAddToCart)$/, async () => {
    await press(/^Add 1 to bag/);
    const sizes = () => screen.queryAllByRole('radio', { name: /^Select / });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 500)));
    if (sizes().length === 0) return;
    await fireEvent.press(sizes()[0]!);
    await press(/^Add 1 to bag/, 'last');
  });
  await go('/closets');
  await press('Open Goa trip');
  await taken('ClosetRemoveItem', () => press(/^Remove .* from closet$/));
  await see('Nothing here yet');

  // Invite links can be turned off; a new one works; the person who used it can leave.
  await press(/Share this closet/);
  const dead = await shareInvite();
  await press('Turn off invite links');
  await taken('ClosetInviteRevoke', () => answerDialog(/turn off/i));
  const alive = await shareInvite();
  await signOut();
  await go({ pathname: '/c/[token]', params: { token: dead } });
  await see('Link not working');
  await joinByInvite(alive, 'Neha', 'neha@example.com', 'orange-bicycle-5');
  await go('/closets');
  await press('Open Goa trip');
  await press('More options');
  await press('Leave closet');
  await taken('ClosetLeave', () => answerDialog(/leave/i));
  await signOut();
  await signIn(...owner);
  await go('/closets');
  await press('Open Goa trip');
  await press('More options');
  await press('Delete closet');
  await taken('ClosetDelete', () => answerDialog(/delete/i));

  // A shop with one piece: gone once passed, back after "Start swiping again", even though the
  // pass had not reached Core yet when it was pressed.
  await vendor('/shop', { brand: 'Kite Street' });
  await go('/stores');
  await press(/^Kite Street/);
  await until(() => expect(topTitle()).toBe('Block print kurti'));
  await swipe('pass');
  await see('You have seen it all');
  await taken('FeedRestart', () => press('Start swiping again'));
  await until(() => expect(topTitle()).toBe('Block print kurti'));

  // A shared product link opens that product.
  await press('Share');
  await press('More ways to share');
  await until(() => expect(shared.at(-1)).toContain('/p/'));
  const slug = /\/p\/([\w-]+)/.exec(shared.at(-1)!)![1]!;
  await go({ pathname: '/p/[slug]', params: { slug } });
  await seeButton('Add to bag');
  await see('Block print kurti');
  // Turning the card over fetches what is written on its back, and its reviews.
  await taken('ProductDetails', () => press('Flip card for details', 'last'));
  await see('Cotton.');

  expectNothingRefused();
  expect(errors.mock.calls).toEqual([]);

  // Not asserted: which of the app's registered queries this walk never sent.
  const documents = JSON.parse(
    readFileSync(join(__dirname, '../src/infrastructure/graphql/gql/persisted-documents.json'), 'utf8'),
  ) as Record<string, string>;
  const names = Object.values(documents).map((text) => /\b(?:query|mutation)\s+(\w+)/.exec(text)?.[1] ?? '?');
  const used = new Set(sent.map((s) => s.operation));
  const unsent = names.filter((name) => !used.has(name));
  process.stdout.write(`Sent ${used.size} of ${names.length} operations. Not sent: ${unsent.join(', ')}\n`);
}, 600_000);
