import { expect, test } from 'vitest';
import { minutesText } from './duration';

test('says minutes in plain words', () => {
  expect(minutesText(0)).toBe('0 min');
  expect(minutesText(45)).toBe('45 min');
  expect(minutesText(60)).toBe('1 h');
  expect(minutesText(350)).toBe('5 h 50 min');
  expect(minutesText(642)).toBe('10 h 42 min');
});
