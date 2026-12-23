import { fireEvent, screen, within } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { findLightOnlyColours, renderWithAppearance, type HostTree } from '../../../test/theme';
import { AppearanceSheet } from '../components/AppearanceSheet';

beforeAll(() => {
  initI18n();
});

const radioNames = () =>
  within(screen.getByTestId('appearance-sheet'))
    .getAllByRole('radio')
    .map((radio) => radio.props.accessibilityLabel as string);

describe('AppearanceSheet', () => {
  it('lists Light, Dark and System, in that order, with the current choice checked', async () => {
    await renderWithAppearance(<AppearanceSheet visible onClose={jest.fn()} />, 'system');
    const sheet = screen.getByTestId('appearance-sheet');
    expect(sheet).toHaveProp('accessibilityLabel', 'Appearance');
    expect(within(sheet).getByRole('header', { name: 'Appearance' })).toBeTruthy();
    expect(radioNames()).toEqual(['Light', 'Dark', 'System']);
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Light' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Dark' })).not.toBeChecked();
  });

  it('a choice applies at once, is saved, and closes the sheet', async () => {
    const onClose = jest.fn();
    const { store, applyScheme } = await renderWithAppearance(<AppearanceSheet visible onClose={onClose} />, 'system');
    expect(screen.getByTestId('appearance-sheet')).toHaveStyle({ backgroundColor: '#FFFFFF' });

    await fireEvent.press(screen.getByRole('radio', { name: 'Dark' }));
    expect(store.write).toHaveBeenLastCalledWith('dark');
    expect(applyScheme).toHaveBeenLastCalledWith('dark');
    expect(onClose).toHaveBeenCalledTimes(1);
    // The sheet is the kit's, so it redraws in the scheme it just set.
    expect(screen.getByTestId('appearance-sheet')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'System' })).not.toBeChecked();

    await fireEvent.press(screen.getByRole('radio', { name: 'System' }));
    expect(store.write).toHaveBeenLastCalledWith('system');
    expect(applyScheme).toHaveBeenLastCalledWith('auto');
    expect(onClose).toHaveBeenCalledTimes(2);
    // A light phone (the preset): System draws light again.
    expect(screen.getByTestId('appearance-sheet')).toHaveStyle({ backgroundColor: '#FFFFFF' });

    await fireEvent.press(screen.getByRole('radio', { name: 'Light' }));
    expect(store.write).toHaveBeenLastCalledWith('light');
    expect(applyScheme).toHaveBeenLastCalledWith('light');
    expect(store.read()).toBe('light');
  });

  it('starts on the saved choice', async () => {
    await renderWithAppearance(<AppearanceSheet visible onClose={jest.fn()} />, 'dark');
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'System' })).not.toBeChecked();
  });

  it('draws in ink and paper in dark', async () => {
    const result = await renderWithAppearance(<AppearanceSheet visible onClose={jest.fn()} />, 'dark');
    expect(screen.getByTestId('appearance-sheet')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(screen.getByRole('header', { name: 'Appearance' })).toHaveStyle({ color: '#FFFCE3' });
    expect(within(screen.getByRole('radio', { name: 'Light' })).getByText('Light')).toHaveStyle({
      color: '#FFFCE3',
    });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
  });

  it('closes from its scrim without changing the choice', async () => {
    const onClose = jest.fn();
    const { store } = await renderWithAppearance(<AppearanceSheet visible onClose={onClose} />, 'light');
    await fireEvent.press(screen.getByTestId('appearance-sheet-scrim', { includeHiddenElements: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(store.write).not.toHaveBeenCalled();
  });

  it('draws nothing while closed', async () => {
    await renderWithAppearance(<AppearanceSheet visible={false} onClose={jest.fn()} />, 'system');
    expect(screen.queryByTestId('appearance-sheet')).toBeNull();
  });
});
