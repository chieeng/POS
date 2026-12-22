import { expect, test } from 'vitest';
import { splitWhole } from './keep-whole';

test('keeps an amount with its unit together', () => {
  expect(splitWhole('Sardines in Tomato Sauce 155 g')).toEqual([
    { text: 'Sardines in Tomato Sauce ', whole: false },
    { text: '155 g', whole: true },
  ]);
  expect(splitWhole('Rice 1.5 kg (sack)')).toEqual([
    { text: 'Rice ', whole: false },
    { text: '1.5 kg', whole: true },
    { text: ' (sack)', whole: false },
  ]);
});

test('keeps a receipt number together', () => {
  expect(splitWhole('voided sale JR-20261221-2W5G-4.')).toEqual([
    { text: 'voided sale ', whole: false },
    { text: 'JR-20261221-2W5G-4', whole: true },
    { text: '.', whole: false },
  ]);
});

test('leaves other text alone', () => {
  expect(splitWhole('Coke 1.5L')).toEqual([{ text: 'Coke 1.5L', whole: false }]);
  expect(splitWhole('')).toEqual([]);
  expect(splitWhole('3 for ₱100')).toEqual([{ text: '3 for ₱100', whole: false }]);
});
