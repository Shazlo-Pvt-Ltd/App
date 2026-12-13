import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { DiscoverHeader } from '../components/DiscoverHeader';

beforeAll(() => {
  initI18n();
});

const handlers = () => ({ onCollection: jest.fn(), onProfile: jest.fn(), onJoin: jest.fn() });

describe('DiscoverHeader', () => {
  it('gives a customer the profile icon, which opens Profile, and no JOIN NOW', async () => {
    const h = handlers();
    await render(<DiscoverHeader isCustomer collection="woman" {...h} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Profile' }));
    expect(h.onProfile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'JOIN NOW' })).toBeNull();
  });

  it('gives a guest JOIN NOW instead of the profile icon', async () => {
    const h = handlers();
    await render(<DiscoverHeader isCustomer={false} collection="woman" {...h} />);
    await fireEvent.press(screen.getByRole('button', { name: 'JOIN NOW' }));
    expect(h.onJoin).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Profile' })).toBeNull();
  });

  it('marks the chosen collection and reports a change', async () => {
    const h = handlers();
    await render(<DiscoverHeader isCustomer collection="woman" {...h} />);
    expect(screen.getByRole('tab', { name: 'WOMAN' }).props.accessibilityState.selected).toBe(true);
    expect(screen.getByRole('tab', { name: 'MAN' }).props.accessibilityState.selected).toBe(false);
    await fireEvent.press(screen.getByRole('tab', { name: 'MAN' }));
    expect(h.onCollection).toHaveBeenCalledWith('man');
  });

  it('shows the Shazlo logo and no coins counter', async () => {
    await render(<DiscoverHeader isCustomer collection="woman" {...handlers()} />);
    expect(screen.getByLabelText('Shazlo')).toBeTruthy();
    expect(screen.queryByLabelText(/coins/i)).toBeNull();
  });
});
