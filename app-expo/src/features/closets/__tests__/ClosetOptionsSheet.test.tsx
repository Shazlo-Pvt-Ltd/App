import { fireEvent, render, screen } from '@testing-library/react-native';

import { initI18n } from '../../../lib/i18n';
import { ClosetOptionsSheet, type ClosetOptionsSheetProps } from '../components/ClosetOptionsSheet';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  type HostTree,
} from '../../../test/theme';

beforeAll(() => {
  initI18n();
});

const handlers = { onClose: jest.fn(), onRename: jest.fn(), onDelete: jest.fn(), onLeave: jest.fn() };

beforeEach(() => jest.clearAllMocks());

const sheet = (props: Partial<ClosetOptionsSheetProps> = {}) => (
  <ClosetOptionsSheet visible closetName="Diwali looks" role="OWNER" {...handlers} {...props} />
);

describe("A closet's More options sheet", () => {
  it('closes, then runs the row picked', async () => {
    await render(sheet());
    await fireEvent.press(screen.getByRole('button', { name: 'Rename closet' }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    expect(handlers.onRename).toHaveBeenCalledTimes(1);
  });

  it('draws Delete in the danger colour and lines between the rows', async () => {
    await render(sheet());
    expect(screen.getByText('Delete closet')).toHaveStyle({ color: lightColors.danger });
    expect(screen.getByRole('button', { name: 'Delete closet' })).toHaveStyle({
      borderTopColor: lightColors.border,
    });
  });
});

// No dark board draws this sheet: it takes the kit's sheet and the dark text and line colours.
describe("A closet's More options sheet in dark", () => {
  it('draws the sheet on card, the rows in paper, Delete in rust and #2E2622 lines', async () => {
    const result = await renderInScheme(sheet(), 'dark');
    expect(screen.getByTestId('closet-options')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(screen.getByRole('header', { name: 'Diwali looks' })).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Rename closet')).toHaveStyle({ color: '#FFFCE3' });
    expect(screen.getByText('Delete closet')).toHaveStyle({ color: '#FFB08A' });
    expect(screen.getByRole('button', { name: 'Delete closet' })).toHaveStyle({ borderTopColor: '#2E2622' });
    expect(screen.getByText('Cancel')).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();
    expect(await findUnchangedColours(sheet())).toEqual([]);
  });
});
