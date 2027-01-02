import { assert, assertEquals } from '@std/assert';
import { FakeGoogle } from './fake-google.ts';
import { handle, type Database, type Job, type Row, widthOf } from './sync.ts';

const TICKET = 'a'.repeat(64);
const pair = await crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
);
const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey));
// Made here for this run: a key that opens nothing.
const KEY = JSON.stringify({
  client_email: 'robot@example.test',
  private_key: `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----\n`,
});

const COLUMNS: Record<number, [string, string][]> = {
  1: [
    ['Total', 'text'],
    ['Today', 'any'],
    ['This month', 'any'],
  ],
  6: [
    ['Receipt', 'text'],
    ['Date', 'date'],
    ['Total', 'money'],
  ],
  8: [
    ['SKU', 'text'],
    ['Name', 'text'],
  ],
  5: [
    ['Date', 'date'],
    ['Product', 'text'],
    ['Amount', 'money'],
  ],
};
const NAMES: Record<number, string> = { 1: 'Summary', 6: 'Sales', 8: 'Products', 5: 'Items sold' };

const MONTH = 1_000_000;
/** The database's side, as its own tests hold it to (630_sheet_rows.sql, 650_sheet_months.sql).
 * Sales and Products stand for the tabs without months, Items sold for a long list. */
class FakeDatabase implements Database {
  ready = false;
  month = 3;
  written = new Set<string>();
  tabs = [6, 8];
  rows: Row[] = [];
  reports: (string | null)[] = [];
  claimed = 0;
  claim(ticket: string): Promise<Job[] | null> {
    this.claimed++;
    if (ticket !== TICKET) return Promise.resolve(null);
    return Promise.resolve([
      {
        file: 1,
        kind: 'store',
        ready: this.ready,
        spreadsheet: 'STOREFILE000000000000000',
        month: this.month,
        tabs: this.tabs.map((tab) => ({
          tab,
          name: NAMES[tab],
          columns: COLUMNS[tab],
          months: tab === 5,
          lines: [0, 1, 2, 3, 4, 12].flatMap((month) => {
            const had = this.rows.filter(
              (r) =>
                r.tab === tab &&
                Math.floor(r.row / MONTH) === month &&
                this.written.has(`${tab}:${r.row}`),
            );
            return had.length ? [Math.max(...had.map((r) => r.row))] : [];
          }),
        })),
      },
    ]);
  }
  batch(_file: number, _kind: string, limit: number): Promise<Row[]> {
    return Promise.resolve(
      this.rows
        .filter((r) => r.cells)
        .sort((a, b) => a.tab - b.tab || a.row - b.row)
        .slice(0, limit),
    );
  }
  sent(_file: number, taken: { tab: number; row: number; hash: string }[]): Promise<void> {
    for (const t of taken) {
      const row = this.rows.find((r) => r.tab === t.tab && r.row === t.row)!;
      this.written.add(`${t.tab}:${t.row}`);
      if (row.hash === t.hash) row.cells = null as unknown as Row['cells'];
    }
    return Promise.resolve();
  }
  markReady(): Promise<void> {
    this.ready = true;
    return Promise.resolve();
  }
  report(_file: number, _kind: string, problem: string | null): Promise<void> {
    this.reports.push(problem);
    return Promise.resolve();
  }
  put(tab: number, row: number, cells: (string | number)[]) {
    const old = this.rows.find((r) => r.tab === tab && r.row === row);
    const hash = crypto.randomUUID();
    if (old) Object.assign(old, { cells, hash });
    else this.rows.push({ tab, row, hash, cells });
  }
  /** Lines of a month in Items sold; its own line follows, with the total. */
  items(month: number, ...amounts: number[]) {
    const mine = () => this.rows.filter((r) => r.tab === 5 && Math.floor(r.row / MONTH) === month);
    for (const amount of amounts) {
      const row = month * MONTH + Math.max(1, mine().length);
      this.put(5, row, [46388, `item ${month}-${row % MONTH}`, amount]);
      this.totals.set(month, (this.totals.get(month) ?? 0) + amount);
      this.put(5, month * MONTH, [`Month ${month}`, '', this.totals.get(month)!]);
    }
  }
  totals = new Map<number, number>();
}

const post = (body: unknown) =>
  new Request('http://x/sheet-sync', { method: 'POST', body: JSON.stringify(body) });

async function run(db: FakeDatabase, google: FakeGoogle, key: string | undefined = KEY) {
  const response = await handle(post({ ticket: TICKET }), { db, key, fetch: google.fetch });
  return { status: response.status, body: await response.text(), last: db.reports.at(-1) };
}

async function filled(...more: number[]) {
  const db = new FakeDatabase();
  db.tabs = [...more, ...db.tabs];
  const google = new FakeGoogle();
  db.put(6, 2, ['R-1', 46388, 150]);
  db.put(6, 3, ['R-2', 46388, 75.5]);
  db.put(8, 2, ['S1', 'Rice']);
  await run(db, google);
  return { db, google };
}

Deno.test('a call without the right ticket does nothing', async () => {
  const db = new FakeDatabase();
  const google = new FakeGoogle();
  for (const body of [{}, { ticket: 'short' }, { ticket: 7 }, null, { ticket: 'b'.repeat(64) }]) {
    const response = await handle(post(body), { db, key: KEY, fetch: google.fetch });
    assertEquals(response.status, 401);
  }
  assertEquals(
    (await handle(new Request('http://x/'), { db, key: KEY, fetch: google.fetch })).status,
    401,
  );
  assertEquals(db.claimed, 1, 'only a ticket of the right form reaches the database');
  assertEquals(google.calls, []);
});

Deno.test('the first time it makes the tabs and fills them', async () => {
  const { db, google } = await filled();
  assertEquals(
    google.tabs.map((t) => t.title),
    ['Sales', 'Products'],
    'the empty first tab is gone',
  );
  assertEquals(google.row('Sales', 1), ['Receipt', 'Date', 'Total', 'Line']);
  assertEquals(google.row('Sales', 2), ['R-1', 46388, 150, 2], 'each line carries its number');
  assertEquals(google.row('Products', 2), ['S1', 'Rice', 2]);
  assertEquals([db.ready, db.reports], [true, [null]]);
});

const side = (google: FakeGoogle, title: string, row: number) =>
  Array.from(
    { length: google.tab(title).columnCount - 1 },
    (_, c) => google.look(title, row, c + 1).horizontalAlignment,
  ).join(' ');

Deno.test('every column has a width, and its heading stands on the side of its cells', async () => {
  const { google } = await filled();
  for (const row of [1, 2, 3]) assertEquals(side(google, 'Sales', row), 'LEFT RIGHT RIGHT');
  for (const row of [1, 2]) assertEquals(side(google, 'Products', row), 'LEFT LEFT');
  assertEquals(
    google.tabs.map((t) => t.widths.length),
    [3, 2],
  );
  assert(google.tabs.every((t) => t.widths.every((w) => w >= 80)));
  assertEquals(google.look('Sales', 1, 1).textFormat?.bold, true);
  assertEquals(google.look('Sales', 2, 1).textFormat, undefined, 'only the heading is bold');
  assertEquals(google.look('Sales', 3, 2).numberFormat?.pattern, 'mmm d, yyyy');
  assertEquals(google.look('Sales', 3, 3).numberFormat?.pattern, '#,##0.00');
});

Deno.test('a width somebody set by hand stays', async () => {
  const { db, google } = await filled();
  google.tab('Sales').widths[0] = 300;
  db.put(6, 4, ['R-3', 46388, 20]);
  await run(db, google);
  assertEquals(google.tab('Sales').widths[0], 300);
});

Deno.test('Summary: money with two decimals, its two counts whole, all on the right', async () => {
  const db = new FakeDatabase();
  db.tabs = [1];
  const google = new FakeGoogle();
  for (let i = 2; i <= 13; i++) db.put(1, i, [`Line ${i}`, i, i]);
  await run(db, google);
  const money = '#,##0.00';
  // Line 4 is "Number of sales", line 13 "Sale lines without a cost" (630_sheet_rows.sql).
  for (const column of [2, 3]) {
    assertEquals(
      [2, 3, 4, 5, 12, 13].map((r) => google.look('Summary', r, column).numberFormat?.pattern),
      [money, money, '#,##0', money, money, '#,##0'],
    );
  }
  for (const row of [1, 2, 4, 13]) assertEquals(side(google, 'Summary', row), 'LEFT RIGHT RIGHT');
});

Deno.test('a name like a formula stays that text', async () => {
  const { db, google } = await filled();
  db.put(8, 3, ['S2', '=1+1']);
  await run(db, google);
  assertEquals(google.row('Products', 3), ['S2', '=1+1', 3]);
});

Deno.test('a changed row is written over its own line, a gone one is emptied', async () => {
  const { db, google } = await filled();
  db.put(6, 2, ['R-1', 46388, 0]);
  db.put(6, 3, ['', '', '']);
  await run(db, google);
  assertEquals(google.row('Sales', 2), ['R-1', 46388, 0, 2]);
  assertEquals(google.row('Sales', 3), ['', '', '', 3]);
  assertEquals(google.row('Sales', 4), ['', '', '', '']);
});

Deno.test('nothing new is a good time too, and writes nothing', async () => {
  const { db, google } = await filled();
  google.calls = [];
  assertEquals((await run(db, google)).last, null);
  assert(!google.calls.some((c) => c.endsWith('batchUpdate')));
});

Deno.test('more rows than the tab has lines: it grows', async () => {
  const { db, google } = await filled();
  for (let i = 4; i <= 4500; i++) db.put(6, i, [`R-${i}`, 46388, i]);
  assertEquals((await run(db, google)).last, null);
  assertEquals(google.row('Sales', 4500), ['R-4500', 46388, 4500, 4500]);
});

Deno.test('Google took it but the answer was lost: the same lines are written again', async () => {
  const { db, google } = await filled();
  db.put(6, 4, ['R-3', 46388, 20]);
  google.fail = { match: /:batchUpdate$/, status: 503, after: true };
  assertEquals((await run(db, google)).last, 'google_down');
  google.fail = null;
  assertEquals((await run(db, google)).last, null);
  assertEquals(google.row('Sales', 4), ['R-3', 46388, 20, 4]);
  assertEquals(google.row('Sales', 5), ['', '', '', '']);
});

Deno.test('the tabs were made but the answer was lost: they are used, not made again', async () => {
  const db = new FakeDatabase();
  const google = new FakeGoogle();
  google.fail = { match: /:batchUpdate$/, status: 503, after: true };
  assertEquals((await run(db, google)).last, 'google_down');
  google.fail = null;
  assertEquals((await run(db, google)).last, null);
  assertEquals([google.tabs.length, db.ready], [2, true]);
});

// What people do to a sheet. Each stops the copy, changes no cell, and it goes on once undone.
const swap = (google: FakeGoogle) => {
  const { lines } = google.tab('Sales');
  [lines[1], lines[2]] = [lines[2], lines[1]];
};
for (const [what, problem, change, undo] of [
  [
    'a renamed tab',
    'tab_renamed',
    (g) => void (g.tab('Sales').title = 'Benta'),
    (g) => void (g.tab('Benta').title = 'Sales'),
  ],
  [
    'two tabs that took each other’s name',
    'tab_renamed',
    (g) => {
      [g.tabs[0].title, g.tabs[1].title] = ['Products', 'Sales'];
    },
    (g) => {
      [g.tabs[0].title, g.tabs[1].title] = ['Sales', 'Products'];
    },
  ],
  ['a sorted tab', 'lines_moved', swap, swap],
  [
    'a deleted line',
    'lines_moved',
    (g) => void (g.tab('Sales').lines[2].cells[3] = ''),
    (g) => void (g.tab('Sales').lines[2].cells[3] = 3),
  ],
  [
    'something typed below the last line',
    'lines_moved',
    (g) => void (g.tab('Sales').lines[3].cells[3] = 99),
    (g) => void (g.tab('Sales').lines[3].cells[3] = ''),
  ],
  [
    'a changed first line',
    'lines_moved',
    (g) => void (g.tab('Products').lines[0].cells[2] = ''),
    (g) => void (g.tab('Products').lines[0].cells[2] = 'Line'),
  ],
] as [string, string, (g: FakeGoogle) => void, (g: FakeGoogle) => void][]) {
  Deno.test(`${what} stops the copy and nothing is written`, async () => {
    const { db, google } = await filled();
    change(google);
    db.put(6, 2, ['R-1', 46388, 1]);
    db.put(6, 4, ['R-3', 46388, 20]);
    const before = JSON.stringify(google.tabs);
    assertEquals((await run(db, google)).last, problem);
    assertEquals(JSON.stringify(google.tabs), before);
    undo(google);
    assertEquals((await run(db, google)).last, null);
    assertEquals(google.row('Sales', 2), ['R-1', 46388, 1, 2]);
    assertEquals(google.row('Sales', 4), ['R-3', 46388, 20, 4]);
  });
}

Deno.test('a deleted tab stops the copy, and is not made again half empty', async () => {
  const { db, google } = await filled();
  google.tabs = google.tabs.filter((t) => t.title !== 'Products');
  db.put(6, 4, ['R-3', 46388, 20]);
  assertEquals((await run(db, google)).last, 'tab_missing');
  assertEquals([google.tabs.length, google.row('Sales', 4)[0]], [1, '']);
});

Deno.test('a file with something in it is never used', async () => {
  for (const spoil of [
    (g: FakeGoogle) => void (g.tab('Sheet1').lines[2].cells[1] = 'my notes'),
    (g: FakeGoogle) => void g.tabs.push({ ...g.tabs[0], sheetId: 9, title: 'Mine' }),
  ]) {
    const db = new FakeDatabase();
    const google = new FakeGoogle();
    spoil(google);
    const tabs = google.tabs.length;
    assertEquals((await run(db, google)).last, 'not_empty');
    assertEquals(google.tabs.length, tabs);
  }
});

const disabled = { error: { details: [{ reason: 'SERVICE_DISABLED' }] } };
for (const [match, status, body, problem] of [
  [/token$/, 400, {}, 'key_refused'],
  [/token$/, 503, {}, 'google_down'],
  [/^GET sheets/, 403, {}, 'no_access'],
  [/^GET sheets/, 403, disabled, 'api_off'],
  [/^GET sheets/, 404, {}, 'not_found'],
  [/^GET sheets/, 401, {}, 'key_refused'],
  [/^GET sheets/, 429, {}, 'google_down'],
  [/^GET sheets/, 0, {}, 'google_down'],
  [/:batchUpdate$/, 403, {}, 'no_access'],
  [/:batchUpdate$/, 400, {}, 'refused'],
] as [RegExp, number, unknown, string][]) {
  Deno.test(
    `Google answers ${status} to ${match}: ${problem}, and the rows keep waiting`,
    async () => {
      const { db, google } = await filled();
      db.put(6, 4, ['R-3', 46388, 20]);
      google.fail = { match, status, body };
      assertEquals((await run(db, google)).last, problem);
      assertEquals((await db.batch(1, 'store', 10)).length, 1);
    },
  );
}

Deno.test('our own fault is not blamed on Google', async () => {
  const { db, google } = await filled();
  db.batch = () => Promise.reject(new Error('sheet_batch 57014'));
  assertEquals((await run(db, google)).last, 'app_error');
});

Deno.test('no key, or one that is not a key, is said and never shown', async () => {
  const lines: string[] = [];
  const { error, log } = console;
  console.error = console.log = (...parts: unknown[]) => void lines.push(parts.join(' '));
  try {
    for (const [key, problem] of [
      ['', 'no_key'],
      ['SECRET-TEXT', 'key_refused'],
      [JSON.stringify({ client_email: 'SECRET@x', private_key: 'SECRET' }), 'key_refused'],
    ]) {
      const db = new FakeDatabase();
      const result = await run(db, new FakeGoogle(), key);
      assertEquals([result.last, result.status], [problem, 200]);
      assert(!result.body.includes('SECRET'));
    }
    const { db, google } = await filled();
    google.fail = { match: /token$/, status: 400, body: { error: 'SECRET' } };
    await run(db, google);
  } finally {
    Object.assign(console, { error, log });
  }
  assert(!/SECRET|robot|PRIVATE/.test(lines.join()), lines.join());
});

Deno.test('a long heading over short numbers still fits', () => {
  assertEquals(widthOf('Amount', 'money'), 110);
  assert(widthOf('Pay before vale and additions', 'money') > 220);
  assertEquals(widthOf('Reason or note', 'text'), 520);
});

// ---- Months that fold --------------------------------------------------------------------------

const TAB = 'Items sold';
async function months(month = 3) {
  const db = new FakeDatabase();
  db.tabs = [5, 8];
  db.month = month;
  const google = new FakeGoogle();
  db.items(1, 10, 20);
  db.items(2, 30);
  db.items(3, 40, 50);
  assertEquals((await run(db, google)).last, null);
  return { db, google };
}
/** What people see: the month's lines, and for each group its lines (from 1) and if it is closed. */
const names = (google: FakeGoogle) =>
  google
    .shown(TAB)
    .slice(1)
    .map((cells) => cells.join(' ').replace('46388 ', '').replace('  ', ' '));
const groups = (google: FakeGoogle) =>
  google.tab(TAB).groups.map((g) => `${g.start + 1}-${g.end} ${g.collapsed ? 'closed' : 'open'}`);
/** Hidden lines must be exactly those of the closed groups. */
const hiddenRight = (google: FakeGoogle) => {
  const { lines, groups } = google.tab(TAB);
  return lines.every(
    (l, i) => l.hidden === groups.some((g) => g.collapsed && g.start <= i && i < g.end),
  );
};

Deno.test('each month has its line on top, and only the month of now is open', async () => {
  const { google } = await months();
  assertEquals(google.row(TAB, 1), ['Month / Date', 'Product', 'Amount', 'Line']);
  assertEquals(names(google), [
    'Month 1 30',
    'item 1-1 10',
    'item 1-2 20',
    'Month 2 30',
    'item 2-1 30',
    'Month 3 90',
    'item 3-1 40',
    'item 3-2 50',
  ]);
  assertEquals(groups(google), ['3-4 closed', '6-6 closed', '8-9 open']);
  assert(hiddenRight(google));
  // The month's line: bold, its name on the left. The line under it: neither.
  assertEquals(google.look(TAB, 5, 1).textFormat?.bold, true);
  assertEquals(
    [side(google, TAB, 5), side(google, TAB, 6)],
    ['LEFT LEFT RIGHT', 'RIGHT LEFT RIGHT'],
  );
  assertEquals(google.look(TAB, 6, 1).textFormat, undefined);
  assertEquals(google.look(TAB, 5, 3).numberFormat?.pattern, '#,##0.00');
});

Deno.test('a year that is over: every month is closed', async () => {
  const { google } = await months(13);
  assertEquals(groups(google), ['3-4 closed', '6-6 closed', '8-9 closed']);
});

Deno.test(
  'a late line goes into its closed month, which stays closed; nothing is lost',
  async () => {
    const { db, google } = await months();
    db.items(1, 5);
    db.items(3, 60);
    assertEquals((await run(db, google)).last, null);
    assertEquals(names(google), [
      'Month 1 35',
      'item 1-1 10',
      'item 1-2 20',
      'item 1-3 5',
      'Month 2 30',
      'item 2-1 30',
      'Month 3 150',
      'item 3-1 40',
      'item 3-2 50',
      'item 3-3 60',
    ]);
    assertEquals(groups(google), ['3-5 closed', '7-7 closed', '9-11 open']);
    assert(hiddenRight(google));
    assertEquals(google.look(TAB, 5, 1).textFormat, undefined, 'and does not look like a month');
  },
);

Deno.test('a month somebody opened stays open, and one they closed stays closed', async () => {
  const { db, google } = await months();
  const fold = (i: number, collapsed: boolean) => {
    const { lines, groups } = google.tab(TAB);
    groups[i].collapsed = collapsed;
    for (let n = groups[i].start; n < groups[i].end; n++) lines[n].hidden = collapsed;
  };
  fold(0, false);
  fold(2, true);
  db.items(1, 5);
  db.items(3, 60);
  for (let i = 0; i < 3; i++) await run(db, google);
  assertEquals(groups(google), ['3-5 open', '7-7 closed', '9-11 closed']);
  assert(hiddenRight(google));
});

Deno.test('when a month is over it is closed once, also with nothing new to write', async () => {
  const { db, google } = await months();
  db.month = 4;
  await run(db, google);
  assertEquals(groups(google), ['3-4 closed', '6-6 closed', '8-9 closed']);
  assert(hiddenRight(google));
  // Opened again by hand: it stays so, also when April begins to fill.
  google.tab(TAB).groups[2].collapsed = false;
  for (const l of google.tab(TAB).lines.slice(7, 9)) l.hidden = false;
  await run(db, google);
  db.items(4, 1, 2);
  await run(db, google);
  assertEquals(groups(google), ['3-4 closed', '6-6 closed', '8-9 open', '11-12 open']);
  assert(hiddenRight(google));
});

Deno.test('the closing of a month got no answer: it is not closed a second time', async () => {
  const { db, google } = await months();
  db.month = 4;
  google.fail = { match: /:batchUpdate$/, status: 503, after: true };
  assertEquals((await run(db, google)).last, 'google_down');
  google.fail = null;
  google.tab(TAB).groups[2].collapsed = false;
  for (const l of google.tab(TAB).lines.slice(7, 9)) l.hidden = false;
  assertEquals((await run(db, google)).last, null);
  assertEquals(groups(google)[2], '8-9 open');
});

Deno.test('a month that gets its first line late stands in its place, closed', async () => {
  const db = new FakeDatabase();
  db.tabs = [5];
  const google = new FakeGoogle();
  db.items(1, 10);
  db.items(3, 40);
  await run(db, google);
  db.items(2, 30);
  await run(db, google);
  assertEquals(names(google), [
    'Month 1 10',
    'item 1-1 10',
    'Month 2 30',
    'item 2-1 30',
    'Month 3 40',
    'item 3-1 40',
  ]);
  assertEquals(groups(google), ['3-3 closed', '5-5 closed', '7-7 open']);
  assert(hiddenRight(google));
});

for (const after of [false, true]) {
  Deno.test(
    `stopped halfway, ${after ? 'after' : 'before'} Google took it: each line once`,
    async () => {
      const { db, google } = await months();
      db.items(1, 5, 6);
      google.fail = { match: /:batchUpdate$/, status: 503, after };
      assertEquals((await run(db, google)).last, 'google_down');
      google.fail = null;
      // More came in meanwhile, in the same month too, and a line changed.
      db.items(1, 7);
      db.items(2, 8);
      db.put(5, 2 * MONTH + 1, [46388, 'item 2-1', 0]);
      assertEquals((await run(db, google)).last, null);
      assertEquals(names(google), [
        'Month 1 48',
        'item 1-1 10',
        'item 1-2 20',
        'item 1-3 5',
        'item 1-4 6',
        'item 1-5 7',
        'Month 2 38',
        'item 2-1 0',
        'item 2-2 8',
        'Month 3 90',
        'item 3-1 40',
        'item 3-2 50',
      ]);
      assertEquals(groups(google), ['3-7 closed', '9-10 closed', '12-13 open']);
      assert(hiddenRight(google));
    },
  );
}

Deno.test('a whole year in many requests: every line once and in its month', async () => {
  const db = new FakeDatabase();
  db.tabs = [5, 8];
  const google = new FakeGoogle();
  for (const month of [1, 2, 3]) {
    for (let i = 1; i <= 2100; i++) db.put(5, month * MONTH + i, [46388, `${month}-${i}`, 1]);
    db.put(5, month * MONTH, [`Month ${month}`, '', 2100]);
  }
  assertEquals((await run(db, google)).last, null);
  const shown = google.shown(TAB).slice(1);
  assertEquals(shown.length, 3 * 2101);
  assertEquals(
    shown.map((c) => c[1] || c[0]),
    [1, 2, 3].flatMap((m) => [
      `Month ${m}`,
      ...Array.from({ length: 2100 }, (_, i) => `${m}-${i + 1}`),
    ]),
  );
  assertEquals(groups(google), ['3-2102 closed', '2104-4203 closed', '4205-6304 open']);
  assert(hiddenRight(google));
});

for (const [what, change] of [
  [
    'lines of two months changed places',
    (g) => {
      const { lines } = g.tab(TAB);
      [lines[3], lines[5]] = [lines[5], lines[3]];
    },
  ],
  ['a line in a closed month was deleted', (g) => void g.tab(TAB).lines.splice(2, 1)],
  [
    'a line was put in',
    (g) => void g.tab(TAB).lines.splice(3, 0, { cells: [], looks: [], hidden: false }),
  ],
  ['the line of a month was deleted', (g) => void g.tab(TAB).lines.splice(4, 1)],
] as [string, (g: FakeGoogle) => void][]) {
  Deno.test(`${what}: the copy stops and nothing is written`, async () => {
    const { db, google } = await months();
    change(google);
    db.items(3, 60);
    const before = JSON.stringify(google.tabs);
    assertEquals((await run(db, google)).last, 'lines_moved');
    assertEquals(JSON.stringify(google.tabs), before);
  });
}

Deno.test('two lines inside a month changed places: neither is written over', async () => {
  const { db, google } = await months();
  db.items(3, 60);
  await run(db, google);
  const { lines } = google.tab(TAB);
  [lines[7], lines[8]] = [lines[8], lines[7]];
  db.put(5, 3 * MONTH + 1, [46388, 'item 3-1', 0]);
  const before = JSON.stringify(google.tabs);
  assertEquals((await run(db, google)).last, 'lines_moved');
  assertEquals(JSON.stringify(google.tabs), before);
});

Deno.test('an older version of the file, without lines it had: the copy stops', async () => {
  const { db, google } = await months();
  const before = structuredClone({ tabs: google.tabs, notes: google.notes });
  db.items(3, 60);
  await run(db, google);
  Object.assign(google, before);
  db.items(3, 70);
  assertEquals((await run(db, google)).last, 'lines_moved');
});

Deno.test(
  'somebody took a group away: the lines go in, and the group does not come back',
  async () => {
    const { db, google } = await months();
    google.tab(TAB).groups.splice(2, 1);
    db.items(3, 60);
    assertEquals((await run(db, google)).last, null);
    assertEquals(names(google).at(-1), 'item 3-3 60');
    assertEquals(groups(google), ['3-4 closed', '6-6 closed']);
  },
);

Deno.test('a file of before the months is left as it is', async () => {
  const { db, google } = await months();
  google.notes = {};
  db.items(3, 60);
  const before = JSON.stringify(google.tabs);
  assertEquals((await run(db, google)).last, 'old_form');
  assertEquals(JSON.stringify(google.tabs), before);
});

Deno.test('an update is four calls: the key, one look, one check, one request', async () => {
  const { db, google } = await months();
  google.calls = [];
  db.items(1, 5);
  db.items(3, 60);
  db.put(8, 2, ['S1', 'Rice']);
  await run(db, google);
  assertEquals(
    google.calls.map((c) => c.replace(/^(\w+) .*?([:/]\w+)$/, '$1 $2')),
    ['POST /token', 'GET /STOREFILE000000000000000', 'GET :batchGet', 'POST :batchUpdate'],
  );
});
