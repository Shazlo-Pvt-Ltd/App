import { useCallback, useContext, useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Pressable,
  View,
  type AccessibilityActionEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';

import { useTranslation } from '../../../lib/i18n';
import {
  Button,
  Gradient,
  Icon,
  makeStyles,
  MIN_TOUCH_TARGET_DP,
  radii,
  Text,
  useWashes,
  type IconName,
} from '../../../ui';
import { LESSON_CARD_HEIGHT_DP, LessonCard } from '../components/LessonCard';
import { useSwipeCard, type SwipeDirection } from '../hooks/useSwipeCard';

export interface SwipeLessonScreenProps {
  /** Skip, Start swiping and the last swipe all end the lesson. */
  onDone: () => void;
}

type StepKey = 'like' | 'pass' | 'bag' | 'save';

interface Step {
  key: StepKey;
  /** The swipe this step teaches; only it moves the lesson on. */
  direction: SwipeDirection;
  /** The screen reader action that does the same, named as the deck names it. */
  action: string;
  arrow: IconName;
  stamp: IconName;
  stampFilled: boolean;
  /** The design's still of the step: where the idle hint leans the card (dp and degrees). */
  pose: { x: number; y: number; deg: number };
}

/** The four steps, S-02 to S-05. */
const STEPS: readonly Step[] = [
  {
    key: 'like',
    direction: 'LIKE',
    action: 'like',
    arrow: 'arrowR',
    stamp: 'heart',
    stampFilled: true,
    pose: { x: 58, y: 8, deg: 8 },
  },
  {
    key: 'pass',
    direction: 'DISLIKE',
    action: 'pass',
    arrow: 'arrowL',
    stamp: 'x',
    stampFilled: false,
    pose: { x: -58, y: 8, deg: -8 },
  },
  {
    key: 'bag',
    direction: 'CART',
    action: 'addToBag',
    arrow: 'arrowU',
    stamp: 'bag',
    stampFilled: false,
    pose: { x: 0, y: -36, deg: 0 },
  },
  {
    key: 'save',
    direction: 'SAVE',
    action: 'save',
    arrow: 'arrowD',
    stamp: 'bookmark',
    stampFilled: true,
    pose: { x: 0, y: 36, deg: 0 },
  },
];
const LAST_STEP = STEPS.length - 1;

const NO_INSETS = { top: 0, bottom: 0, left: 0, right: 0 };

/** The top row: Skip's 48 target starts 14 down, so its 16/600 word sits at y 28 and "1 of 4" at y 30. */
const TOP_ROW_TOP_DP = 14;
/** The card's stage starts under the top row and ends 20 above the panel, so the card's middle is at y 256. */
const STAGE_TOP_DP = TOP_ROW_TOP_DP + MIN_TOUCH_TARGET_DP;
const STAGE_BOTTOM_DP = 20;
/** The panel runs from y 470 to the bottom of the 844 board. */
const PANEL_HEIGHT_DP = 374;
/** The button sits 34 above the bottom. */
const PANEL_BOTTOM_DP = 34;

/** The idle hint: wait, lean into the step's pose, hold, come back. */
const HINT_WAIT_MS = 600;
const HINT_LEAN_MS = 700;
const HINT_HOLD_MS = 500;
const HINT_BACK_MS = 500;

/**
 * The four-swipe lesson (S-02 to S-05, change 7). Each step shows a practice card leaning the way
 * it teaches: dragging it that way, its screen reader action or Next moves on, and the last step
 * ends the lesson. Any other drag springs back. The card is bundled demo data: nothing here records
 * a swipe or asks Core for anything. Skip ends the lesson from any step; Android Back goes to the
 * previous step, and on the first leaves the lesson as usual. Screen readers hear each new step, and
 * after the card's own action their focus moves to the next card, since the old one is gone.
 */
export function SwipeLessonScreen({ onDone }: SwipeLessonScreenProps) {
  const { t } = useTranslation();
  const styles = useStyles();
  const w = useWashes();
  const insets = useContext(SafeAreaInsetsContext) ?? NO_INSETS;
  const [step, setStep] = useState(0);
  // Mirrors `step` for callbacks that arrive late, such as a card that finishes flying after Next.
  const current = useRef(0);
  const finished = useRef(false);
  const [cardScale, setCardScale] = useState(1);
  // The step whose card takes screen reader focus when it appears: the one after a step left
  // through the card's own action, whose view is gone with the old card.
  const [focusCardOf, setFocusCardOf] = useState<number | null>(null);
  // The step screen readers were last told about; the first is read with the screen.
  const announced = useRef(step);
  const { key, arrow } = STEPS[step]!;
  const last = step === LAST_STEP;

  function goTo(index: number, focusCard = false): void {
    current.current = index;
    setFocusCardOf(focusCard ? index : null);
    setStep(index);
  }

  function finish(): void {
    if (finished.current) return;
    finished.current = true;
    onDone();
  }

  /** Moves on from a step, unless the lesson has already left it. */
  function advanceFrom(index: number, byCardAction = false): void {
    if (finished.current || current.current !== index) return;
    if (index === LAST_STEP) finish();
    else goTo(index + 1, byCardAction);
  }

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (finished.current || current.current === 0) return false;
      current.current -= 1;
      setFocusCardOf(null);
      setStep(current.current);
      return true;
    });
    return () => subscription.remove();
  }, []);

  // Next keeps focus on the button and the card's action removes the card, so neither reads the new
  // step out: it is announced, counter first, as the screen shows it.
  useEffect(() => {
    if (announced.current === step) return;
    announced.current = step;
    AccessibilityInfo.announceForAccessibility(
      `${t('lesson.counter', { n: step + 1 })}. ${t(`howItWorks.tips.${STEPS[step]!.key}.title`)}`,
    );
  }, [step, t]);

  /** On a short phone the card shrinks to fit its stage; it never grows past the design's size. */
  function onStageLayout(event: LayoutChangeEvent): void {
    const room = event.nativeEvent.layout.height - STAGE_BOTTOM_DP;
    setCardScale(Math.min(1, Math.max(0, room) / LESSON_CARD_HEIGHT_DP));
  }

  return (
    <Gradient colors={w.deck.colors} locations={w.deck.locations} style={styles.root}>
      <View
        style={[styles.topRow, { top: insets.top + TOP_ROW_TOP_DP, left: 20 + insets.left, right: 12 + insets.right }]}
      >
        <Text variant="sectionLabel" color="textOnWash" style={styles.counter}>
          {t('lesson.counter', { n: step + 1 })}
        </Text>
        <Pressable accessibilityRole="button" onPress={finish} style={styles.skip}>
          <Text variant="button" color="textOnWash" style={styles.skipLabel}>
            {t('lesson.skip')}
          </Text>
        </Pressable>
      </View>

      <View
        collapsable={false}
        onLayout={onStageLayout}
        style={[
          styles.stage,
          { marginTop: insets.top + STAGE_TOP_DP, marginLeft: insets.left, marginRight: insets.right },
        ]}
      >
        <PracticeCard
          key={step}
          step={STEPS[step]!}
          scale={cardScale}
          takeFocus={focusCardOf === step}
          onSwiped={(byAction) => advanceFrom(step, byAction)}
        />
      </View>

      <View
        testID="lesson-panel"
        style={[
          styles.panel,
          {
            minHeight: PANEL_HEIGHT_DP + insets.bottom,
            paddingBottom: PANEL_BOTTOM_DP + insets.bottom,
            paddingLeft: 24 + insets.left,
            paddingRight: 24 + insets.right,
          },
        ]}
      >
        <View
          style={styles.pills}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          testID="lesson-pills"
        >
          {STEPS.map((each, index) => (
            <View key={each.key} style={[styles.pill, index === step && styles.pillCurrent]} />
          ))}
        </View>
        <View style={styles.heading}>
          <View style={styles.arrow} testID="lesson-arrow">
            <Icon name={arrow} size={22} color="lessonArrow" />
          </View>
          <Text variant="title" accessibilityRole="header" style={styles.title}>
            {t(`howItWorks.tips.${key}.title`)}
          </Text>
        </View>
        <Text color="textSecondary" style={styles.body}>
          {t(`howItWorks.tips.${key}.body`)}
        </Text>
        <Text variant="caption" color="textTertiary" style={styles.hint}>
          {t(`lesson.tryIt.${key}`)}
        </Text>
        <View style={styles.grow} />
        <Button label={last ? t('lesson.start') : t('lesson.next')} size="large" onPress={() => advanceFrom(step)} />
      </View>
    </Gradient>
  );
}

interface PracticeCardProps {
  step: Step;
  /** 1 at the design's size; less on a phone too short for it. */
  scale: number;
  /** Moves screen reader focus to the card once it is laid out. */
  takeFocus: boolean;
  /** The card left the screen the step's way: by its screen reader action, or by a finger. */
  onSwiped: (byAction: boolean) => void;
}

/**
 * The draggable practice card of one step. A release the step's way flies off; any other springs
 * back. While no finger holds it, it leans into the step's pose and back, over and over; with reduce
 * motion on it holds the pose still instead, as the design draws it.
 */
function PracticeCard({ step, scale, takeFocus, onSwiped }: PracticeCardProps) {
  const { t } = useTranslation();
  const hint = useIdleHint();
  const view = useRef<ComponentRef<typeof View>>(null);
  const focused = useRef(false);
  // Sent off by the screen reader action rather than a finger.
  const byAction = useRef(false);

  const card = useSwipeCard({
    enabled: true,
    testID: 'lesson-pan',
    onGrab: hint.stop,
    onRelease: (direction) => {
      if (direction === step.direction) return 'fly';
      hint.start();
      return 'spring';
    },
    onFlown: () => onSwiped(byAction.current),
  });

  function onLayout(event: LayoutChangeEvent): void {
    card.onLayout(event);
    if (!takeFocus || focused.current || !view.current) return;
    focused.current = true;
    AccessibilityInfo.sendAccessibilityEvent(view.current, 'focus');
  }

  const lean = hint.lean;

  const leanStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: lean.value * step.pose.x },
      { translateY: lean.value * step.pose.y },
      { rotate: `${lean.value * step.pose.deg}deg` },
    ],
  }));

  // Screen readers swipe through the step's one action; it runs the same path as a finger.
  function onAccessibilityAction(event: AccessibilityActionEvent): void {
    if (event.nativeEvent.actionName !== step.action) return;
    hint.stop();
    byAction.current = true;
    card.flyOff(step.direction);
  }

  return (
    <GestureDetector gesture={card.gesture}>
      <Animated.View
        ref={view}
        style={card.animatedStyle}
        onLayout={onLayout}
        accessible
        accessibilityLabel={t('lesson.card', { title: t('lesson.demo.title') })}
        // The same demo piece on every step: the hint says which swipe this card wants.
        accessibilityHint={t(`howItWorks.tips.${step.key}.title`)}
        accessibilityActions={[{ name: step.action, label: t(`lesson.action.${step.key}`) }]}
        onAccessibilityAction={onAccessibilityAction}
        testID="lesson-card"
      >
        <Animated.View style={leanStyle}>
          <View style={{ transform: [{ scale }] }}>
            <LessonCard stamp={step.stamp} stampFilled={step.stampFilled} stampLabel={t(`lesson.stamp.${step.key}`)} />
          </View>
        </Animated.View>
      </Animated.View>
    </GestureDetector>
  );
}

interface IdleHint {
  /** 0 at rest, 1 in the step's pose. */
  lean: SharedValue<number>;
  /** Eases back to rest, then leans into the pose and back over and over; with reduce motion, holds the pose. */
  start: () => void;
  /** Stops the hint where it is, for example when a finger takes the card. */
  stop: () => void;
}

/** The practice card's idle hint. It starts when the card mounts and stops when it unmounts. */
function useIdleHint(): IdleHint {
  const reduceMotion = useReducedMotion();
  const lean = useSharedValue(reduceMotion ? 1 : 0);

  const start = useCallback(() => {
    if (reduceMotion) {
      lean.set(1);
      return;
    }
    const easing = Easing.inOut(Easing.quad);
    const cycle = withSequence(
      withDelay(HINT_WAIT_MS, withTiming(1, { duration: HINT_LEAN_MS, easing })),
      withDelay(HINT_HOLD_MS, withTiming(0, { duration: HINT_BACK_MS, easing })),
    );
    lean.set(withSequence(withTiming(0, { duration: HINT_BACK_MS, easing }), withRepeat(cycle, -1)));
  }, [lean, reduceMotion]);

  const stop = useCallback(() => cancelAnimation(lean), [lean]);

  useEffect(() => {
    start();
    return stop;
  }, [start, stop]);

  return { lean, start, stop };
}

// Exactly as in the screens (S-02 to S-05), measured from the safe area. Panel: pills 28 below its
// top edge, the arrow circle 20 below them, the body 18 below the circle, the hint 12.25 below the
// body's line; the button 34 above the bottom. In dark the wash is flat ink, the arrow amber (S-02).
const useStyles = makeStyles((c) => ({
  root: { flex: 1 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: STAGE_BOTTOM_DP },
  panel: {
    backgroundColor: c.card,
    borderTopLeftRadius: radii.sheet,
    borderTopRightRadius: radii.sheet,
    paddingTop: 28,
    shadowColor: c.shadowInk,
    shadowOpacity: 0.08,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: -8 },
    // Above the card's own 8, so a card dragged down passes under the panel.
    elevation: 12,
  },
  pills: { flexDirection: 'row', gap: 6 },
  pill: { width: 6, height: 6, borderRadius: 3, backgroundColor: c.sheetHandle },
  pillCurrent: { width: 22, backgroundColor: c.brand },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 20 },
  arrow: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: c.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { flex: 1, lineHeight: 27.6, letterSpacing: -0.5 },
  body: { marginTop: 18, lineHeight: 21.75 },
  hint: { marginTop: 12.25, lineHeight: 18.2 },
  grow: { flexGrow: 1 },
  // Drawn over the card, which can be dragged up under it, but read first by screen readers.
  topRow: {
    position: 'absolute',
    zIndex: 1,
    height: MIN_TOUCH_TARGET_DP,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  counter: { lineHeight: 15.6, letterSpacing: 0.4 },
  skip: {
    minWidth: MIN_TOUCH_TARGET_DP,
    minHeight: MIN_TOUCH_TARGET_DP,
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  skipLabel: { lineHeight: 19.2, textAlign: 'right' },
}));
