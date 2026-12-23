import Ionicons from '@expo/vector-icons/Ionicons';
import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { AccessibilityInfo, BackHandler, processColor } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';

import { initI18n } from '../../../lib/i18n';
import {
  findLightOnlyColours,
  findUnchangedColours,
  lightColors,
  renderInScheme,
  styleOf,
  type HostTree,
} from '../../../test/theme';
import { SwipeLessonScreen } from '../screens/SwipeLessonScreen';

beforeAll(() => {
  initI18n();
});

/** The glyph a vector-icon font draws for a name. */
const glyph = (code: number | string) => (typeof code === 'number' ? String.fromCodePoint(code) : code);

const STEPS = [
  {
    counter: '1 of 4',
    title: 'Swipe right to like',
    body: 'We learn your taste from every swipe.',
    hint: 'Try it: drag the card to the right, or tap Next.',
    stamp: 'LIKE',
    action: 'like',
    actionLabel: 'Like',
    drag: { translationX: 200, translationY: 0 },
  },
  {
    counter: '2 of 4',
    title: 'Swipe left to pass',
    body: 'You will see fewer pieces like it.',
    hint: 'Try it: drag the card to the left, or tap Next.',
    stamp: 'PASS',
    action: 'pass',
    actionLabel: 'Pass',
    drag: { translationX: -200, translationY: 0 },
  },
  {
    counter: '3 of 4',
    title: 'Swipe up to add to bag',
    body: 'It goes straight to My Bag. Pick the size there.',
    hint: 'Try it: drag the card up, or tap Next.',
    stamp: 'BAG',
    action: 'addToBag',
    actionLabel: 'Add to bag',
    drag: { translationX: 0, translationY: -150 },
  },
  {
    counter: '4 of 4',
    title: 'Swipe down to save',
    body: 'Keep it in a closet to decide later.',
    hint: 'Try it: drag the card down, or tap Start swiping.',
    stamp: 'CLOSET',
    action: 'save',
    actionLabel: 'Save to closet',
    drag: { translationX: 0, translationY: 150 },
  },
] as const;

const onDone = jest.fn();

// No Apollo client, swipe queue or session provider: the lesson must not need them, so it cannot
// record a swipe or call Core.
async function open() {
  await render(
    <GestureHandlerRootView>
      <SwipeLessonScreen onDone={onDone} />
    </GestureHandlerRootView>,
  );
  await layoutCard();
}

/** The practice card at the design's 240x340, so drags are measured against its real size. */
const layoutCard = () =>
  fireEvent(screen.getByTestId('lesson-card'), 'layout', { nativeEvent: { layout: { width: 240, height: 340 } } });

/** Lets the JS-thread callbacks run: the release, then the card's flight. */
async function settle() {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
}

const next = () => fireEvent.press(screen.getByRole('button', { name: 'Next' }));

async function goToStep(index: number) {
  for (let i = 0; i < index; i += 1) await next();
  await layoutCard();
}

const drag = (at: { translationX: number; translationY: number }) =>
  act(async () => {
    const pan = createGestureController('lesson-pan');
    const event = { ...at, velocityX: 0, velocityY: 0 };
    pan.begin();
    pan.activate();
    pan.update(event);
    pan.end(event);
    await settle();
  });

const accessibilityAction = (actionName: string) =>
  act(async () => {
    fireEvent(screen.getByTestId('lesson-card'), 'accessibilityAction', { nativeEvent: { actionName } });
    await settle();
  });

const expectStep = (index: number) => {
  const step = STEPS[index]!;
  expect(screen.getByText(step.counter)).toBeTruthy();
  expect(screen.getByRole('header', { name: step.title })).toBeTruthy();
};

beforeEach(() => {
  jest.clearAllMocks();
});

describe('SwipeLessonScreen', () => {
  it('shows each step: counter, title, body, hint and the card stamp, as on S-02 to S-05', async () => {
    await open();
    for (const [index, step] of STEPS.entries()) {
      expectStep(index);
      expect(screen.getByText(step.body)).toBeTruthy();
      expect(screen.getByText(step.hint)).toBeTruthy();
      // The practice card is one element for screen readers, so its own text is hidden.
      expect(screen.getByText(step.stamp, { includeHiddenElements: true })).toBeTruthy();
      if (index < STEPS.length - 1) await next();
    }
    expect(onDone).not.toHaveBeenCalled();
  });

  it('shows the demo piece on the card', async () => {
    await open();
    expect(screen.getByText('Mid Rise Barrel Jeans', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('₹2,999', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByText('4.6', { includeHiddenElements: true })).toBeTruthy();
    expect(screen.getByLabelText('Practice card: Mid Rise Barrel Jeans')).toBeTruthy();
  });

  it('Next moves on one step at a time', async () => {
    await open();
    await next();
    expectStep(1);
    await next();
    expectStep(2);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("names the last step's button Start swiping, which ends the lesson", async () => {
    await open();
    await goToStep(3);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Start swiping' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it.each([0, 1, 2, 3])('Skip ends the lesson from step %i', async (index) => {
    await open();
    await goToStep(index);
    expectStep(index);
    await fireEvent.press(screen.getByRole('button', { name: 'Skip' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("offers screen readers only the step's own action, which moves on like a swipe", async () => {
    await open();
    for (const [index, step] of STEPS.entries()) {
      const card = screen.getByTestId('lesson-card');
      expect(card.props.accessibilityActions).toEqual([{ name: step.action, label: step.actionLabel }]);
      // Another step's action does nothing here.
      const other = STEPS[(index + 1) % STEPS.length]!.action;
      await accessibilityAction(other);
      expectStep(index);
      await accessibilityAction(step.action);
      if (index < STEPS.length - 1) expectStep(index + 1);
    }
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("moves on when the card is dragged the step's way, and the last swipe ends the lesson", async () => {
    await open();
    for (const [index, step] of STEPS.entries()) {
      await layoutCard();
      await drag(step.drag);
      if (index < STEPS.length - 1) expectStep(index + 1);
    }
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('springs the card back from a drag the other way or too short, and stays on the step', async () => {
    await open();
    await drag({ translationX: -200, translationY: 0 });
    expectStep(0);
    await drag({ translationX: 0, translationY: -150 });
    expectStep(0);
    await drag({ translationX: 30, translationY: 0 });
    expectStep(0);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ends the lesson only once, even if Start swiping is pressed twice', async () => {
    await open();
    await goToStep(3);
    const start = screen.getByRole('button', { name: 'Start swiping' });
    await fireEvent.press(start);
    await fireEvent.press(start);
    await accessibilityAction('save');
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('Android Back goes to the previous step, and on the first step leaves it to the screen', async () => {
    type Listener = Parameters<typeof BackHandler.addEventListener>[1];
    const listeners: Listener[] = [];
    jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
      listeners.push(listener);
      return { remove: () => listeners.splice(listeners.indexOf(listener), 1) };
    });
    await open();
    const back = async () => {
      let handled: boolean | null | undefined = false;
      await act(async () => {
        handled = listeners.at(-1)?.({ type: 'hardwareBackPress', timeStamp: Date.now() });
      });
      return handled;
    };

    await next();
    await next();
    expectStep(2);
    expect(await back()).toBe(true);
    expectStep(1);
    expect(await back()).toBe(true);
    expectStep(0);
    expect(await back()).toBe(false);
    expectStep(0);
    expect(onDone).not.toHaveBeenCalled();
  });

  it('tells screen readers each new step, counter first, but not the first one, which opens with the screen', async () => {
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility);
    await open();
    expect(announce).not.toHaveBeenCalled();
    // Next keeps focus on the button, so the new step is announced.
    await next();
    expect(announce).toHaveBeenLastCalledWith('2 of 4. Swipe left to pass');
    // The card's own action takes the card away; the step it leads to is announced too.
    await accessibilityAction('pass');
    expect(announce).toHaveBeenLastCalledWith('3 of 4. Swipe up to add to bag');
    await layoutCard();
    await drag(STEPS[2].drag);
    expect(announce).toHaveBeenLastCalledWith('4 of 4. Swipe down to save');
    expect(announce).toHaveBeenCalledTimes(3);
  });

  it("moves screen reader focus to the next card after the card's own action, and only then", async () => {
    const focus = jest.mocked(AccessibilityInfo.sendAccessibilityEvent);
    await open();
    expect(focus).not.toHaveBeenCalled();

    await accessibilityAction('like');
    expectStep(1);
    await layoutCard();
    expect(focus).toHaveBeenCalledTimes(1);
    expect(focus).toHaveBeenLastCalledWith(expect.anything(), 'focus');
    // Once: a later layout of the same card leaves focus where the person put it.
    await layoutCard();
    expect(focus).toHaveBeenCalledTimes(1);

    // Next keeps focus on the button, and a finger needs no help.
    await next();
    await layoutCard();
    await drag(STEPS[2].drag);
    await layoutCard();
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("names each step's swipe on the practice card, which shows the same piece every time", async () => {
    await open();
    for (const [index, step] of STEPS.entries()) {
      expect(screen.getByTestId('lesson-card').props.accessibilityHint).toBe(step.title);
      if (index < STEPS.length - 1) await next();
    }
  });

  it('marks the current step pill in navy and the others in grey', async () => {
    await open();
    await next();
    const pills = screen.getByTestId('lesson-pills', { includeHiddenElements: true }).children;
    expect(pills).toHaveLength(4);
    pills.forEach((pill, index) => {
      if (typeof pill === 'string') throw new Error('a pill is a view');
      expect(pill).toHaveStyle(
        index === 1
          ? { width: 22, backgroundColor: lightColors.brand }
          : { width: 6, backgroundColor: lightColors.sheetHandle },
      );
    });
  });

  describe('in each theme (S-02 to S-05)', () => {
    const HIDDEN = { includeHiddenElements: true };
    const ui = () => (
      <GestureHandlerRootView>
        <SwipeLessonScreen onDone={onDone} />
      </GestureHandlerRootView>
    );
    const wash = () => {
      // The screen's first gradient is its wash; the card's photo shade comes after it.
      const [gradient] = screen.container.queryAll((node) => node.type === 'ViewManagerAdapter_ExpoLinearGradient');
      if (!gradient) throw new Error('no wash');
      return gradient.props.colors as unknown;
    };
    const arrowIcon = () =>
      within(screen.getByTestId('lesson-arrow')).getByText(glyph(Ionicons.glyphMap['arrow-forward']), HIDDEN);
    const hand = () =>
      within(screen.getByTestId('lesson-finger', HIDDEN)).getByText(
        glyph(MaterialCommunityIcons.glyphMap['hand-pointing-up']),
        HIDDEN,
      );
    const pills = () =>
      screen.getByTestId('lesson-pills', HIDDEN).children.map((pill) => {
        if (typeof pill === 'string') throw new Error('a pill is a view');
        return pill;
      });

    /** The lesson card's photo overlays, which the design keeps in both themes. */
    const overlays = () => ({
      stamp: styleOf(screen.getByTestId('lesson-stamp', HIDDEN)),
      finger: styleOf(screen.getByTestId('lesson-finger', HIDDEN)),
      hand: styleOf(hand()).color,
      stampLabel: styleOf(screen.getByText('LIKE', HIDDEN)).color,
    });

    it('draws dark: the flat ink wash, paper counter and Skip, the #1A1512 panel and an amber arrow', async () => {
      const result = await renderInScheme(ui(), 'dark');
      expect(wash()).toEqual(['#0E0B09', '#0E0B09'].map((colour) => processColor(colour)));
      expect(screen.getByText('1 of 4')).toHaveStyle({ color: '#FFFCE3' });
      expect(screen.getByText('Skip')).toHaveStyle({ color: '#FFFCE3' });
      expect(screen.getByTestId('lesson-panel')).toHaveStyle({ backgroundColor: '#1A1512' });
      const [first, ...others] = pills();
      expect(first).toHaveStyle({ backgroundColor: '#FAB62A' });
      others.forEach((pill) => expect(pill).toHaveStyle({ backgroundColor: '#4A3F37' }));
      expect(screen.getByTestId('lesson-arrow')).toHaveStyle({ backgroundColor: '#241D19' });
      expect(arrowIcon()).toHaveStyle({ color: '#FAB62A' });
      expect(screen.getByRole('header', { name: STEPS[0].title })).toHaveStyle({ color: '#FFFCE3' });
      expect(screen.getByText(STEPS[0].body)).toHaveStyle({ color: '#D9CFC2' });
      expect(screen.getByText(STEPS[0].hint)).toHaveStyle({ color: '#B5AA9C' });
      expect(screen.getByRole('button', { name: 'Next' })).toHaveStyle({ backgroundColor: '#FAB62A' });
      expect(screen.getByText('Next')).toHaveStyle({ color: '#17120E' });
      // Under the bundled photo: the placeholder follows the theme (decision D1).
      expect(screen.getByTestId('lesson-card-face', HIDDEN)).toHaveStyle({ backgroundColor: '#241D19' });
      expect(findLightOnlyColours(result.toJSON() as HostTree)).toEqual([]);
      // The practice card (its photo, the stamp, the finger and the text on the photo) is kept in both
      // themes; its colours are compared one by one below.
      expect(await findUnchangedColours(ui(), { allow: { testIDs: ['lesson-card'] } })).toEqual([]);
    });

    it('keeps light: the lilac wash and the #111111 arrow on #F2F2F4', async () => {
      await renderInScheme(ui(), 'light');
      expect(wash()).toEqual(['#5F5770', '#9C94AC', '#D8D3E0', '#F4F2F7', '#FFFFFF'].map((c) => processColor(c)));
      expect(screen.getByTestId('lesson-arrow')).toHaveStyle({ backgroundColor: '#F2F2F4' });
      expect(arrowIcon()).toHaveStyle({ color: '#111111' });
      expect(screen.getByTestId('lesson-panel')).toHaveStyle({ backgroundColor: '#FFFFFF' });
      expect(screen.getByTestId('lesson-card-face', HIDDEN)).toHaveStyle({ backgroundColor: '#EDEDF0' });
    });

    it("draws the practice card's stamp, finger circle and hand the same in both themes", async () => {
      const light = await renderInScheme(ui(), 'light');
      const inLight = overlays();
      await light.unmount();
      await renderInScheme(ui(), 'dark');
      expect(overlays()).toEqual(inLight);
      expect(inLight.stamp).toMatchObject({ backgroundColor: 'rgba(255, 255, 255, 0.18)', borderColor: '#FFFFFF' });
      expect(inLight.finger).toMatchObject({ backgroundColor: 'rgba(255, 255, 255, 0.95)' });
      expect(inLight.hand).toBe('#111111');
      expect(inLight.stampLabel).toBe('#FFFFFF');
    });
  });
});
