import { fireEvent, render, screen } from '@testing-library/react-native';
import { Linking } from 'react-native';

import { initI18n } from '../../../lib/i18n';
import { AboutScreen } from '../screens/AboutScreen';
import { HelpScreen } from '../screens/HelpScreen';

beforeAll(() => {
  initI18n();
});

let openURL: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
});

describe('AboutScreen', () => {
  const onBack = jest.fn();
  const open = () => render(<AboutScreen onBack={onBack} />);

  it("shows the design's title, logo and story", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'About us' })).toBeTruthy();
    expect(screen.getByLabelText('Shazlo')).toBeTruthy();
    expect(screen.getByText(/So we made shopping feel like discovering/)).toBeTruthy();
    expect(screen.getByText('Made in Ahmedabad')).toBeTruthy();
    expect(screen.getByText('Shazlo Private Limited')).toBeTruthy();
  });

  it('opens the website and writes to the contact address', async () => {
    await open();
    await fireEvent.press(screen.getByRole('link', { name: 'Website' }));
    await fireEvent.press(screen.getByRole('link', { name: 'Contact us' }));
    expect(openURL).toHaveBeenNthCalledWith(1, 'https://shazlo.store');
    expect(openURL).toHaveBeenNthCalledWith(2, 'mailto:connect@shazlo.store');
  });

  it('leaves out the Instagram row while its address is unknown', async () => {
    await open();
    expect(screen.queryByRole('link', { name: 'Instagram' })).toBeNull();
  });

  it('the back arrow goes back', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('HelpScreen', () => {
  const handlers = { onBack: jest.fn(), onOrders: jest.fn(), onClosets: jest.fn() };
  const open = () => render(<HelpScreen {...handlers} />);

  it("shows the design's questions and contact card", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Help and support' })).toBeTruthy();
    expect(screen.getByText('COMMON QUESTIONS')).toBeTruthy();
    expect(screen.getByText('Still need help?')).toBeTruthy();
    expect(screen.getByText('connect@shazlo.store')).toBeTruthy();
  });

  it('sends the order and return questions to Orders, and closets to Closets', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Where is my order?' }));
    await fireEvent.press(screen.getByRole('button', { name: 'How do I return something?' }));
    await fireEvent.press(screen.getByRole('button', { name: 'How do closets work?' }));
    expect(handlers.onOrders).toHaveBeenCalledTimes(2);
    expect(handlers.onClosets).toHaveBeenCalledTimes(1);
  });

  it('Email us writes to the support address', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Email us' }));
    expect(openURL).toHaveBeenCalledWith('mailto:connect@shazlo.store');
  });

  it('the back arrow goes back', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Back' }));
    expect(handlers.onBack).toHaveBeenCalledTimes(1);
  });
});
