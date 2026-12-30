import { render, screen } from '@testing-library/react';
import { createElement } from 'react';
import { describe, expect, test } from 'vitest';
import { DateInput } from '@/components/ui/date-input';
import { Input } from '@/components/ui/input';
import { shortDate } from './short-date';

const today = new Date('2026-12-22T04:00:00Z');

describe('date boxes say "Dec 21" (QA, Dec 21)', () => {
  test('this year: month and day; another year: with the year', () => {
    expect(shortDate('2026-12-21', today)).toBe('Dec 21');
    expect(shortDate('2026-01-05', today)).toBe('Jan 5');
    expect(shortDate('2025-12-21', today)).toBe('Dec 21, 2025');
  });

  test('empty or broken values give nothing', () => {
    expect(shortDate('', today)).toBe('');
    expect(shortDate('12/21/2026', today)).toBe('');
    expect(shortDate('2026-13-01', today)).toBe('');
  });

  test('a date box keeps its yyyy-mm-dd value and shows the words on top', () => {
    const thisYear = new Date()
      .toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' })
      .slice(0, 4);
    render(
      createElement(DateInput, {
        'aria-label': 'Day',
        value: `${thisYear}-12-21`,
        onChange: () => {},
      }),
    );
    expect(screen.getByLabelText('Day')).toHaveValue(`${thisYear}-12-21`);
    expect(screen.getByTestId('date-words')).toHaveTextContent(/^Dec 21$/);
  });

  test('Input with type="date" uses it; an empty box shows no words', () => {
    render(
      createElement(Input, { type: 'date', 'aria-label': 'From', value: '', onChange: () => {} }),
    );
    expect(screen.getByLabelText('From')).toHaveAttribute('type', 'date');
    expect(screen.queryByTestId('date-words')).toBeNull();
  });
});
