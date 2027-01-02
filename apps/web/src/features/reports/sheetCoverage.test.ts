import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DAYS_HEADERS, summaryCsv as attendanceCsv } from '@/features/attendance/report';
import { CSV_HEADERS } from '@/features/catalog/export';
import { agingCsv } from '@/features/credit/data';
import { DRAWER_CSV_HEADERS } from '@/features/drawer/report';
import { historyCsv } from '@/features/payroll/history';
import { itemsCsv, periodsCsv, summaryCsv } from './csv';
import type { Report } from './data';

/**
 * SYS-05 (the owner's decision of Jan 1, 2027): everything the CSV files hold is in the Google
 * Sheet too. A new CSV column, line or file fails here until it has its place there.
 */
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));
const src = path('../..');
const migrations = path('../../../../../supabase/migrations');

const newest = readdirSync(migrations)
  .sort()
  .map((name) => readFileSync(`${migrations}/${name}`, 'utf8'))
  .filter((text) => /function private\.sheet_layout\(\)\s+returns/.test(text))
  .pop()!;
const layout = new Map(
  [
    ...newest.matchAll(/\(\d+::smallint, '(store|private)', '([^']+)', '\w+', '(\[\[.*?\]\])'/g),
  ].map(([, , name, columns]) => [
    name!,
    (JSON.parse(columns!) as [string, string][]).map(([heading]) => heading),
  ]),
);

/** The cells of the first line that starts with `first`. */
const line = (csv: string, first: string) =>
  csv
    .replace('\uFEFF', '')
    .split('\r\n')
    .find((each) => each.startsWith(first))!
    .split(',');
const firstCells = (csv: string) =>
  csv
    .replace('\uFEFF', '')
    .split('\r\n')
    .map((each) => each.split(',')[0]!)
    .filter(Boolean);

const report = {
  from: '2027-01-01',
  to: '2027-01-01',
  totals: { sales: 0, count: 0, discounts: 0, refunds: 0, net: 0 },
  profit: {
    goods: 0,
    cost: 0,
    linesWithoutCost: 0,
    returnedRefunds: 0,
    returnedCost: 0,
    gross: 0,
  },
  byMethod: [],
  byPerson: [],
  items: [],
} as unknown as Report;

/** Each CSV: its headings, and the tabs and columns they are in when the words differ. */
const files: [
  name: string,
  headings: readonly string[],
  tabs: string[],
  other: Record<string, string>,
][] = [
  [
    'report summary',
    firstCells(summaryCsv(report)).filter((cell) => cell !== 'Report'),
    ['Summary', 'Profit', 'By payment', 'By seller', 'By day'],
    {
      'Discounts (deals and presets)': 'Summary line: Discounts',
      'Net sales': 'Net',
      'Goods sold (after discounts)': 'Goods sold',
      'Cost of goods sold': 'Cost of goods',
      'Cost of items back in stock': 'Cost back in stock',
      'Number of sales': 'Sales',
      Method: 'Paid by',
      Salesperson: 'Seller',
    },
  ],
  ['by day', line(periodsCsv([], 'day'), 'Date'), ['By day'], {}],
  ['by week', line(periodsCsv([], 'week'), 'Week'), ['By week'], {}],
  ['by month', line(periodsCsv([], 'month'), 'Month'), ['By month'], {}],
  ['items', line(itemsCsv(report), 'Product'), ['Items cost'], { Quantity: 'Qty' }],
  [
    'attendance days',
    DAYS_HEADERS,
    ['Attendance', 'Attendance pay'],
    { Person: 'Name', Status: 'Day', 'Time in': 'In', 'Time out': 'Out' },
  ],
  [
    'attendance summary',
    line(attendanceCsv([], { from: '', to: '' }, new Map()), 'Person'),
    ['Days worked', 'Month pay'],
    {
      Person: 'Name',
      From: 'Month',
      To: 'Month',
      'Days counted': 'Days',
      'Times late': 'Late',
      'Late (min) on days with no time out': 'Late (min) with no time out',
      'Late minutes to price in payroll': 'Late minutes to price',
    },
  ],
  [
    'products',
    CSV_HEADERS,
    ['Products', 'Costs'],
    { 'Reorder level': 'Low at', 'Stock on hand': 'In stock' },
  ],
  ['utang', line(agingCsv([], '2027-01-01'), 'Customer'), ['Utang'], {}],
  ['payroll', line(historyCsv([]), 'First day'), ['Payroll'], {}],
  ['cash drawer', DRAWER_CSV_HEADERS, ['Drawer details'], { 'Reason / note': 'Reason or note' }],
];

describe('the Google Sheet holds everything the CSV files do (SYS-05)', () => {
  it('reads the tabs', () => {
    expect(layout.size).toBe(20);
  });

  it.each(files)('%s: every heading has a place', (_name, headings, tabs, other) => {
    const places = [...tabs.flatMap((tab) => layout.get(tab)!), 'Summary line: Discounts'];
    expect(headings.length).toBeGreaterThan(2);
    expect(headings.filter((each) => !places.includes(other[each] ?? each))).toEqual([]);
  });

  it('knows every CSV of the app', () => {
    const makers = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
      .filter((name) => /\$\{BOM\}/.test(readFileSync(`${src}/${name}`, 'utf8')))
      .map((name) => name.replaceAll('\\', '/'))
      .sort();
    expect(makers).toEqual([
      'features/attendance/report.ts',
      'features/catalog/export.ts',
      'features/credit/data.ts',
      'features/drawer/report.ts',
      'features/payroll/history.ts',
      'features/reports/csv.ts',
    ]);
  });

  it('has every kind of line of the cash drawer file', () => {
    // These are in tabs of their own.
    const elsewhere = [
      'Cash sales',
      'GCash',
      'Maya',
      'Utang',
      'Sold by ',
      'Expected',
      'Counted',
      'Over/short',
      'Discounts given',
    ];
    const code = readFileSync(`${src}/features/drawer/report.ts`, 'utf8');
    const types = [...code.matchAll(/(?:type|label): ['`]([A-Z][^'`$]*)/g)].map(
      (match) => match[1]!,
    );
    expect(types).toEqual(expect.arrayContaining(['Opened', 'Sales', 'Voided ', 'Damaged ']));
    const missing = types.filter(
      (type) =>
        !elsewhere.includes(type) &&
        !newest.includes(`'${type}`) &&
        !(type.endsWith(' refunds') && newest.includes(`w.label || ' refunds'`)),
    );
    expect(missing).toEqual([]);
  });
});
