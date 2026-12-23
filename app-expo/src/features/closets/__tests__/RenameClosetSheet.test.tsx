import type { MockedResponse } from '@apollo/client/testing';
import { MockedProvider } from '@apollo/client/testing/react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import { createCache } from '../../../infrastructure/graphql/cache';
import { initI18n } from '../../../lib/i18n';
import { CLOSET_RENAME } from '../api/closetManage';
import { RenameClosetSheet } from '../components/RenameClosetSheet';
import { findLightOnlyColours, findUnchangedColours, renderInScheme, type HostTree } from '../../../test/theme';

beforeAll(() => {
  initI18n();
});

const handlers = { onClose: jest.fn(), onRenamed: jest.fn(), onGone: jest.fn() };

beforeEach(() => jest.clearAllMocks());

/** Core's answer to a rename to `name`: the closet with it, or a refusal with `code`. */
function renamed(name: string): MockedResponse {
  return {
    request: { query: CLOSET_RENAME, variables: { closetId: 'c1', name } },
    result: { data: { closetRename: { __typename: 'Closet', id: 'c1', name } } },
  };
}
function refused(name: string, code: string): MockedResponse {
  return {
    request: { query: CLOSET_RENAME, variables: { closetId: 'c1', name } },
    result: { errors: [{ message: 'refused', extensions: { code, extra: {} } }] },
  };
}

function open(mocks: MockedResponse[] = [], { shared = false, currentName = 'Diwali looks' } = {}) {
  return render(
    <MockedProvider mocks={mocks} cache={createCache()}>
      <RenameClosetSheet
        visible
        closetId="c1"
        currentName={currentName}
        shared={shared}
        otherNames={['Office wear', 'Wedding guest']}
        {...handlers}
      />
    </MockedProvider>,
  );
}

const field = () => screen.getByLabelText('Closet name');
const save = () => screen.getByRole('button', { name: 'Save' });

async function saveAs(name: string) {
  await fireEvent.changeText(field(), name);
  await fireEvent.press(save());
}

describe('Rename closet', () => {
  it("starts with the closet's name, under the sheet's title and with its help line", async () => {
    await open();
    expect(screen.getByRole('header', { name: 'Rename closet' })).toBeTruthy();
    expect(field().props.value).toBe('Diwali looks');
    expect(screen.getByText('Pick a name you will recognise.')).toBeTruthy();
  });

  it('tells a shared closet that everyone in it sees the new name', async () => {
    await open([], { shared: true });
    expect(screen.getByText('Everyone in this closet sees the new name.')).toBeTruthy();
    expect(screen.queryByText('Pick a name you will recognise.')).toBeNull();
  });

  it('keeps Save off until the name changes, spaces around it aside', async () => {
    await open();
    expect(save()).toBeDisabled();
    await fireEvent.changeText(field(), '  Diwali looks ');
    expect(save()).toBeDisabled();
    await fireEvent.changeText(field(), 'Festive looks');
    expect(save()).toBeEnabled();
  });

  it('takes new capitals alone as a new name, and sends it trimmed', async () => {
    await open([renamed('Diwali Looks')]);
    await fireEvent.changeText(field(), ' Diwali Looks ');
    expect(save()).toBeEnabled();
    await fireEvent.press(save());
    await waitFor(() => expect(handlers.onRenamed).toHaveBeenCalledTimes(1));
    expect(screen.queryByText(/You already have a closet called/)).toBeNull();
  });

  it('takes a doubled space taken out as a new name', async () => {
    await open([renamed('Diwali looks')], { currentName: 'Diwali  looks' });
    await saveAs('Diwali looks');
    await waitFor(() => expect(handlers.onRenamed).toHaveBeenCalledTimes(1));
  });

  it('asks for a name, and at most 80 characters, before sending anything', async () => {
    const answer = jest.fn(() => ({ data: { closetRename: { __typename: 'Closet', id: 'c1', name: 'x' } } }));
    await open([{ request: { query: CLOSET_RENAME, variables: { closetId: 'c1', name: '' } }, result: answer }]);
    await saveAs('   ');
    expect(screen.getByText('Give it a name.')).toBeTruthy();
    await saveAs('x'.repeat(81));
    expect(screen.getByText('Use at most 80 characters.')).toBeTruthy();
    expect(answer).not.toHaveBeenCalled();
    expect(handlers.onRenamed).not.toHaveBeenCalled();
  });

  it("refuses the name of another of the person's closets before sending anything", async () => {
    const answer = jest.fn(() => ({
      data: { closetRename: { __typename: 'Closet', id: 'c1', name: 'office wear' } },
    }));
    await open([
      { request: { query: CLOSET_RENAME, variables: { closetId: 'c1', name: 'office wear' } }, result: answer },
    ]);
    await saveAs(' office wear ');
    expect(screen.getByText('You already have a closet called Office wear.')).toBeTruthy();
    // The help line gives way to the error.
    expect(screen.queryByText('Pick a name you will recognise.')).toBeNull();
    expect(answer).not.toHaveBeenCalled();
  });

  it('sends the name trimmed, and says when it is done', async () => {
    await open([renamed('Festive looks')]);
    await saveAs('  Festive looks ');
    await waitFor(() => expect(handlers.onRenamed).toHaveBeenCalledTimes(1));
    expect(handlers.onClose).not.toHaveBeenCalled();
  });

  it('says only editors can change the closet when Core refuses a viewer', async () => {
    await open([refused('Festive looks', 'closet_read_only')]);
    await saveAs('Festive looks');
    expect(await screen.findByText('Only editors can change this closet.')).toBeTruthy();
    expect(handlers.onRenamed).not.toHaveBeenCalled();
  });

  it('says so when the phone is offline, and keeps the name typed', async () => {
    await open([
      {
        request: { query: CLOSET_RENAME, variables: { closetId: 'c1', name: 'Festive looks' } },
        error: new Error('Network request failed'),
      },
    ]);
    await saveAs('Festive looks');
    expect(await screen.findByText('You are offline. Try again when you are back online.')).toBeTruthy();
    expect(field().props.value).toBe('Festive looks');
    expect(save()).toBeEnabled();
  });

  it("shows Core's refusal of the name on the field, until the name changes", async () => {
    await open([refused('Festive looks', 'validation_error')]);
    await saveAs('Festive looks');
    expect(await screen.findByText('Use at most 80 characters.')).toBeTruthy();
    await fireEvent.changeText(field(), 'Festive');
    expect(screen.queryByText('Use at most 80 characters.')).toBeNull();
  });

  it('says it failed for any other refusal', async () => {
    await open([refused('Festive looks', 'internal')]);
    await saveAs('Festive looks');
    expect(await screen.findByText('Could not rename the closet. Try again.')).toBeTruthy();
  });

  it('hands back to the screen when the closet is no longer there', async () => {
    await open([refused('Festive looks', 'not_found')]);
    await saveAs('Festive looks');
    await waitFor(() => expect(handlers.onGone).toHaveBeenCalledTimes(1));
    expect(handlers.onRenamed).not.toHaveBeenCalled();
  });

  it('closes from Cancel and from the scrim', async () => {
    await open();
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(handlers.onClose).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByTestId('rename-closet-sheet-scrim', { includeHiddenElements: true }));
    expect(handlers.onClose).toHaveBeenCalledTimes(2);
  });
});

// No dark board draws this sheet: it takes the kit's sheet, field and button values.
describe('Rename closet in dark', () => {
  const ui = (
    <MockedProvider mocks={[]} cache={createCache()}>
      <RenameClosetSheet
        visible
        closetId="c1"
        currentName="Diwali looks"
        shared={false}
        otherNames={[]}
        {...handlers}
      />
    </MockedProvider>
  );

  it('draws the sheet and the field on card, with paper text and the dark cursor', async () => {
    const result = await renderInScheme(ui, 'dark');
    expect(screen.getByTestId('rename-closet-sheet')).toHaveStyle({ backgroundColor: '#1A1512' });
    expect(screen.getByRole('header', { name: 'Rename closet' })).toHaveStyle({ color: '#FFFCE3' });
    expect(field()).toHaveStyle({ backgroundColor: '#1A1512', borderColor: '#4A3F37', color: '#FFFCE3' });
    expect(field().props.cursorColor).toBe('#FFFCE3');
    expect(screen.getByText('Pick a name you will recognise.')).toHaveStyle({ color: '#B5AA9C' });
    expect(screen.getByText('Cancel')).toHaveStyle({ color: '#FFFCE3' });
    expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
    await result.unmount();
    expect(await findUnchangedColours(ui)).toEqual([]);
  });
});
