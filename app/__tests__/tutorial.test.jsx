// The tutorial is drawn over the home screen. The home screen must stay the same one from start to
// end: a new one loads the feed again, and a swipe on the old one is lost.
import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import HomeT from '../src/tutorials/HomewithTutorial';

const mockMounted = jest.fn();
const mockDispatch = jest.fn();

jest.mock('../src/screens/Home', () => {
  const { useEffect } = require('react');
  return function Home() {
    useEffect(() => { mockMounted(); }, []);
    return null;
  };
});
jest.mock('../src/utils/useReduceMotion', () => () => true);
jest.mock('@react-native-async-storage/async-storage', () => ({ setItem: jest.fn(async () => {}) }));
jest.mock('@react-navigation/native', () => ({
  CommonActions: { reset: state => state },
  useNavigation: () => ({ dispatch: mockDispatch }),
}));

let screen;
const wait = ms => act(async () => { jest.advanceTimersByTime(ms); });
const button = id => screen.root.findAll(node => node.props.testID === id && node.props.onPress)[0];
const tap = id => act(async () => { button(id).props.onPress(); });
const shows = text => screen.root.findAllByType(Text).some(node => String(node.props.children).includes(text));

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  await act(async () => { screen = ReactTestRenderer.create(<HomeT />); });
  await wait(1000);
});

afterEach(async () => {
  await act(async () => { screen.unmount(); });
  jest.useRealTimers();
});

test('someone who taps Next at once is not sent back to the first page', async () => {
  await tap('tutorial-next');
  expect(shows('Swipe Right to Like')).toBe(true);
  await wait(5000);
  expect(shows('Swipe Right to Like')).toBe(true);
});

test('the home screen under it is the same one until the end', async () => {
  for (let page = 0; button('tutorial-next'); page++) {
    expect(page).toBeLessThan(20);
    await tap('tutorial-next');
  }
  await tap('tutorial-done');
  await wait(5000);
  expect(mockMounted).toHaveBeenCalledTimes(1);
  expect(button('tutorial-next')).toBeUndefined(); // it does not start again either
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('tutorialCompleted', 'true');
  expect(mockDispatch.mock.calls).toEqual([[{ index: 0, routes: [{ name: 'Home' }] }]]);
});
