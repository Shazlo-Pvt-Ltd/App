import { fireEvent, render, screen, within } from '@testing-library/react-native';
import { Keyboard, Linking, Platform, ScrollView } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostNode,
  type HostTree,
} from '../../../test/theme';
import { fontFamily, radii } from '../../../ui';
import { FeedbackScreen } from '../screens/FeedbackScreen';

beforeAll(() => {
  initI18n();
});

/** Every host node under a node (or a tree), parents first. */
function hostNodes(tree: HostTree | HostNode): HostNode[] {
  const roots = tree === null ? [] : Array.isArray(tree) ? tree : [tree];
  return roots.flatMap((node) => [
    node,
    ...hostNodes((node.children ?? []).filter((child): child is HostNode => typeof child !== 'string')),
  ]);
}

/** The colours of the Ionicons glyphs under a node. */
const iconColours = (node: HostTree | HostNode) =>
  hostNodes(node)
    .filter((child) => styleOf(child).fontFamily === 'ionicons')
    .map((icon) => styleOf(icon).color);

let openURL: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});

/** The fields of a mailto link, decoded. */
function mailFields(url: string): { address: string; fields: Record<string, string> } {
  const [address = '', query = ''] = url.split('?');
  const fields: Record<string, string> = {};
  for (const pair of query.split('&')) {
    const [name = '', value = ''] = pair.split('=');
    fields[name] = decodeURIComponent(value);
  }
  return { address, fields };
}

describe('FeedbackScreen', () => {
  const handlers = { onBack: jest.fn(), onSent: jest.fn() };
  const open = () => render(<FeedbackScreen {...handlers} />);
  const send = () => screen.getByRole('button', { name: 'Send feedback' });
  const topic = (name: string) => screen.getByRole('radio', { name });
  const message = () => screen.getByLabelText('Your message');

  it("shows the design's title, questions and empty message box", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Give your feedback' })).toBeTruthy();
    expect(screen.getByText(/We read every message/)).toHaveStyle({ fontSize: 15, color: lightColors.textSecondary });
    expect(screen.getByText('How is Shazlo so far?')).toHaveStyle({ fontSize: 14, fontFamily: fontFamily.bold });
    expect(screen.getByText('What is it about?')).toBeTruthy();
    expect(screen.getByText('Your message')).toBeTruthy();
    expect(message()).toHaveStyle({ height: 138, borderRadius: radii.field, borderColor: lightColors.borderControl });
    expect(message().props.placeholder).toBe('I would love it if...');
    expect(message().props.maxLength).toBe(2000);
  });

  it('Send is disabled at first', async () => {
    await open();
    expect(send()).toBeDisabled();
  });

  it('four stars enable Send', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: '4 stars' }));
    expect(screen.getByRole('radio', { name: '4 stars' })).toBeChecked();
    expect(send()).toBeEnabled();
  });

  it('a message alone enables Send, but spaces do not', async () => {
    await open();
    await fireEvent.changeText(message(), '   ');
    expect(send()).toBeDisabled();
    await fireEvent.changeText(message(), 'More kurtas please');
    expect(send()).toBeEnabled();
  });

  it('topics are single-choice radios, none picked at first, and a second tap clears', async () => {
    await open();
    const names = ['Swiping', 'Recommendations', 'Closets', 'Checkout', 'Something else'];
    for (const name of names) expect(topic(name)).not.toBeChecked();

    await fireEvent.press(topic('Swiping'));
    expect(topic('Swiping')).toBeChecked();
    // The picked chip is the kit's solid navy one; the others stay white with a border.
    expect(topic('Swiping')).toHaveStyle({ backgroundColor: lightColors.brand });
    expect(topic('Closets')).toHaveStyle({ backgroundColor: lightColors.card, borderColor: lightColors.chipBorder });
    await fireEvent.press(topic('Closets'));
    expect(topic('Closets')).toBeChecked();
    expect(topic('Swiping')).not.toBeChecked();
    await fireEvent.press(topic('Closets'));
    for (const name of names) expect(topic(name)).not.toBeChecked();
    // A topic alone is not feedback.
    await fireEvent.press(topic('Checkout'));
    expect(send()).toBeDisabled();
  });

  it('Send opens the mail app with the feedback written out, then calls onSent', async () => {
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: '4 stars' }));
    await fireEvent.press(topic('Swiping'));
    await fireEvent.changeText(message(), '  I would love it if the deck had kurtas & sarees.  ');
    await fireEvent.press(send());

    expect(openURL).toHaveBeenCalledTimes(1);
    const url = openURL.mock.calls[0][0] as string;
    expect(url.startsWith('mailto:connect@shazlo.store?subject=')).toBe(true);
    const { address, fields } = mailFields(url);
    expect(address).toBe('mailto:connect@shazlo.store');
    expect(fields.subject).toBe('Feedback on the Shazlo app');
    expect(fields.body).toBe(
      'Rating: 4 of 5\nAbout: Swiping\n\n' +
        'I would love it if the deck had kurtas & sarees.\n\n' +
        `App version: 4.0.0 (${Platform.OS})`,
    );
    expect(handlers.onSent).toHaveBeenCalledTimes(1);
  });

  it('a second tap while the mail app opens does not write a second mail', async () => {
    openURL.mockReturnValueOnce(new Promise(() => undefined));
    await open();
    await fireEvent.press(screen.getByRole('radio', { name: '5 stars' }));
    await fireEvent.press(send());
    expect(send()).toBeBusy();
    await fireEvent.press(send());
    expect(openURL).toHaveBeenCalledTimes(1);
    expect(handlers.onSent).not.toHaveBeenCalled();
  });

  it('with no mail app, says where to write and stays', async () => {
    openURL.mockRejectedValueOnce(new Error('No app can open this'));
    await open();
    // The live region is there before the notice, so TalkBack reads the notice when it appears.
    expect(screen.getByTestId('feedback-notice')).toHaveProp('accessibilityLiveRegion', 'polite');
    await fireEvent.changeText(message(), 'Hello');
    await fireEvent.press(send());

    const notice = await screen.findByText('No mail app found. Write to us at connect@shazlo.store.');
    expect(within(screen.getByTestId('feedback-notice')).getByRole('alert')).toBe(notice);
    expect(handlers.onSent).not.toHaveBeenCalled();
    // The draft is kept and can be sent again.
    expect(message().props.value).toBe('Hello');
    expect(send()).toBeEnabled();

    // A mail app that takes the second try ends the notice and leaves.
    await fireEvent.press(send());
    expect(openURL).toHaveBeenCalledTimes(2);
    expect(screen.queryByText(/No mail app found/)).toBeNull();
    expect(handlers.onSent).toHaveBeenCalledTimes(1);
  });

  it('with no mail app, puts the keyboard away and scrolls the notice into view once', async () => {
    // The keyboard pushes the box to the bottom of the screen, so the notice under it would be out
    // of sight and Send would look as if it did nothing.
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    const scrollToEnd = jest.spyOn(ScrollView.prototype, 'scrollToEnd');
    openURL.mockRejectedValueOnce(new Error('No app can open this'));
    await open();
    await fireEvent.changeText(message(), 'Hello');
    await fireEvent.press(send());

    // The notice's row: its warning icon and the text.
    const notice = (await screen.findByRole('alert')).parent!;
    expect(dismiss).toHaveBeenCalledTimes(1);
    expect(scrollToEnd).not.toHaveBeenCalled();
    // Once the notice is laid out, the screen scrolls down to it.
    await fireEvent(notice, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 18 } } });
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
    expect(scrollToEnd).toHaveBeenCalledWith({ animated: true });
    // A later layout (the phone turned, say) leaves the scroll where the person put it.
    await fireEvent(notice, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 600, height: 18 } } });
    expect(scrollToEnd).toHaveBeenCalledTimes(1);
    dismiss.mockRestore();
    scrollToEnd.mockRestore();
  });

  it('the back arrow goes back', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
    expect(openURL).not.toHaveBeenCalled();
  });
});

describe('FeedbackScreen in dark (S-41)', () => {
  const ui = <FeedbackScreen onBack={jest.fn()} onSent={jest.fn()} />;
  const topic = (name: string) => screen.getByRole('radio', { name });
  const star = (count: number) => screen.getByRole('radio', { name: count === 1 ? '1 star' : `${count} stars` });
  const message = () => screen.getByLabelText('Your message');

  it('draws the stars, chips, message box and Send in ink and paper', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(styleOf(result.toJSON() as HostNode).backgroundColor).toBe('#0E0B09');
    expect(screen.getByText(/We read every message/)).toHaveStyle({ color: '#D9CFC2' });
    expect(screen.getByText('How is Shazlo so far?')).toHaveStyle({ color: '#FFFCE3' });

    await fireEvent.press(star(3));
    expect([1, 2, 3, 4, 5].flatMap((count) => iconColours(star(count) as unknown as HostNode))).toEqual([
      '#FAB62A',
      '#FAB62A',
      '#FAB62A',
      '#4A3F37',
      '#4A3F37',
    ]);

    await fireEvent.press(topic('Swiping'));
    expect(topic('Swiping')).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(topic('Swiping')).getByText('Swiping')).toHaveStyle({ color: '#17120E' });
    expect(topic('Closets')).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37' });
    expect(within(topic('Closets')).getByText('Closets')).toHaveStyle({ color: '#FFFCE3' });

    expect(message()).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37', color: '#FFFCE3' });
    expect(message().props.placeholderTextColor).toBe('#9A8E80');
    expect(message().props.cursorColor).toBe('#FFFCE3');
    expect(message().props.selectionHandleColor).toBe('#FAB62A');

    const send = screen.getByRole('button', { name: 'Send feedback' });
    expect(send).toBeEnabled();
    expect(send).toHaveStyle({ backgroundColor: '#FAB62A' });
    expect(within(send).getByText('Send feedback')).toHaveStyle({ color: '#17120E' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it("keeps Android's own cursor in light", async () => {
    await renderInScheme(ui, 'light');
    expect(message().props.cursorColor).toBeUndefined();
    expect(message().props.selectionHandleColor).toBeUndefined();
    expect(message().props.placeholderTextColor).toBe(lightColors.placeholder);
  });

  it('changes every colour it draws', async () => {
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
